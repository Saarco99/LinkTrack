import { describe, expect, it, vi } from "vitest";
import { INTEGRATION_DATABASE_URL } from "@tests/integration/config";
import { resetTestDatabase } from "@tests/support/database";
import type { Auth } from "@/server/auth/auth";

// The seed only fills an empty database, and the suite's database is shared
// by every file, so this file gets one of its own. It is set before the
// first env() read, and the cached auth instance is dropped.
const seedDatabaseUrl = new URL(INTEGRATION_DATABASE_URL);
seedDatabaseUrl.pathname = "/linktrack_seed_test";
await resetTestDatabase(seedDatabaseUrl.toString(), "_test");
process.env.DATABASE_URL = seedDatabaseUrl.toString();
delete process.env.OWNER_EMAIL;
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;

const { eq, sql } = await import("drizzle-orm");
const { getAuth } = await import("@/server/auth/auth");
const { db } = await import("@/server/db/client");
const schema = await import("@/server/db/schema");
const { SEED_ARTIST } = await import("@/server/domain/dev-seed");
const { countActivity, getHomeSummary } = await import("@/server/repositories/home");
const { seedDevelopmentDatabase } = await import("./dev-seed");

vi.setConfig({ testTimeout: 60_000 });

async function rowCount(table: Parameters<ReturnType<typeof db>["$count"]>[0]) {
  return db().$count(table);
}

describe("seedDevelopmentDatabase", () => {
  it("refuses in production and writes nothing", async () => {
    expect(await seedDevelopmentDatabase({ nodeEnv: "production" })).toEqual({
      ok: false,
      error: "production",
    });
    expect(await rowCount(schema.user)).toBe(0);
    expect(await rowCount(schema.workspace)).toBe(0);
  });

  it("refuses an app address that is not on this computer, and writes nothing", async () => {
    expect(await seedDevelopmentDatabase({ appUrl: "https://linktrack.app" })).toEqual({
      ok: false,
      error: "not_local",
    });
    expect(await rowCount(schema.user)).toBe(0);
  });

  it("fills an empty database through the app's rules, and sends nothing", async () => {
    const result = await seedDevelopmentDatabase();
    if (!result.ok) throw new Error(result.error);
    const { summary } = result;
    expect(summary).toMatchObject({
      email: SEED_ARTIST.email,
      tracks: 3,
      contacts: 8,
      messages: { draft: 2, approved: 1, sent: 4 },
      visits: 4,
    });
    const { workspaceId } = summary;

    expect(await rowCount(schema.user)).toBe(1);
    expect(await rowCount(schema.workspace)).toBe(1);
    expect(await rowCount(schema.track)).toBe(3);
    expect(await rowCount(schema.contact)).toBe(8);
    expect(await rowCount(schema.campaign)).toBe(1);
    // Real rows, not the in-app sample data.
    expect(await db().$count(schema.track, eq(schema.track.isSample, true))).toBe(0);
    expect(await db().$count(schema.contact, eq(schema.contact.isSample, true))).toBe(0);
    // No audio file: the track that is sent has a made-up link.
    expect(await rowCount(schema.trackAudio)).toBe(0);
    expect(await rowCount(schema.trackAsset)).toBe(1);

    const states = await db()
      .select({ state: schema.message.state, count: sql<number>`count(*)::int` })
      .from(schema.message)
      .groupBy(schema.message.state);
    expect(Object.fromEntries(states.map((row) => [row.state, row.count]))).toEqual({
      draft: 2,
      awaiting_manual: 1,
      sent: 4,
    });
    // Every email is a draft: nothing is queued for the send job.
    const queued = await db()
      .select({ id: schema.message.id })
      .from(schema.message)
      .where(eq(schema.message.state, "queued"));
    expect(queued).toEqual([]);

    const events = await db()
      .select({ type: schema.listenEvent.type, count: sql<number>`count(*)::int` })
      .from(schema.listenEvent)
      .groupBy(schema.listenEvent.type);
    expect(Object.fromEntries(events.map((row) => [row.type, row.count]))).toEqual({
      page_view: 4,
      play_start: 2,
      progress_25: 2,
      progress_50: 2,
      progress_75: 1,
      complete: 1,
      feedback: 1,
    });
    expect(await rowCount(schema.listenSession)).toBe(4);
    expect(await rowCount(schema.feedback)).toBe(1);

    const home = await getHomeSummary(workspaceId);
    expect(home).toMatchObject({
      isSample: false,
      tracks: 3,
      contacts: 8,
      campaigns: 1,
      awaitingManual: 1,
      hasSentMessage: true,
      hasEmailAccount: true,
    });
    const allTime = { from: null, before: null };
    expect(await countActivity(workspaceId, "played", allTime, false)).toBeGreaterThan(0);

    // Timelines read in order: nothing was created after it was sent.
    const [order] = await db()
      .select({
        latestCreated: sql<Date>`max(${schema.messageTransition.createdAt})
          filter (where ${schema.messageTransition.toState} = 'draft')`,
        firstSent: sql<Date>`min(${schema.message.sentAt})`,
      })
      .from(schema.messageTransition)
      .innerJoin(schema.message, eq(schema.message.id, schema.messageTransition.messageId));
    expect(new Date(order?.latestCreated ?? 0).getTime()).toBeLessThan(
      new Date(order?.firstSent ?? 0).getTime(),
    );

    const [answer] = await db().select({ at: schema.feedback.updatedAt }).from(schema.feedback);
    expect(answer?.at.getTime()).toBeLessThan(Date.now() - 24 * 60 * 60 * 1000);

    // The printed password signs in.
    const signedIn = await getAuth().api.signInEmail({
      body: { email: summary.email, password: summary.password },
    });
    expect(signedIn.user.email).toBe(SEED_ARTIST.email);
  });

  it("refuses a database that already has an account", async () => {
    expect(await seedDevelopmentDatabase()).toEqual({ ok: false, error: "not_empty" });
    expect(await rowCount(schema.user)).toBe(1);
  });
});
