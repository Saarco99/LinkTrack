import { randomUUID } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createContact,
  createFullTree,
  createRelease,
  createTrack,
  createWorkspace,
  expectPgError,
} from "@tests/integration/fixtures";
import { db } from "./client";
import { PG_CHECK_VIOLATION, PG_FOREIGN_KEY_VIOLATION, PG_UNIQUE_VIOLATION } from "./errors";
import {
  artistPage,
  artistPagePart,
  campaign,
  campaignRecipient,
  contact,
  listenEvent,
  listenLinkToken,
  message,
  trackAsset,
  workspace,
} from "./schema";

/** Tables that are not owned by one workspace. */
const GLOBAL_TABLES = new Set([
  "user",
  "session",
  "account",
  "verification",
  "two_factor",
  "rate_limit",
  "account_email_limit",
  "workspace",
  "admin_audit_event",
  "billing_connection",
  "billing_event",
  "legal_page",
  "plan_catalog",
  "plan_setting",
  "server_alert",
  // Belongs to the listener, who may have no workspace (ADR-0007); goes with the user.
  "listener_profile",
  // Belongs to the account, which may be a listener's; goes with it.
  "pool_block",
  // The same, for the daily email about the inbox.
  "pool_inbox_email",
  // Who may try the pool before it opens; an address may have no account yet.
  "pool_tester",
  // The same, for notifications on a device (ADR-0009).
  "push_device",
  "push_preference",
  // One key for the whole site.
  "push_key",
  // Totals of the whole pool without names; one row.
  "pool_feed_totals",
]);

/**
 * A private pool is shared by people of several workspaces, so a track in it
 * points at the member who added it without one (ADR-0012), and a like at the
 * member and the track. Their `workspace_id` is the artist's, and
 * `private_pool_track_track_fk` holds it to the track.
 */
const ACROSS_WORKSPACES = [
  "private_pool_like_member_fk",
  "private_pool_like_track_fk",
  "private_pool_track_member_fk",
];

async function domainTables(): Promise<string[]> {
  const result = await db().execute<{ table_name: string }>(sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
  `);
  return result.rows.map((row) => row.table_name).filter((name) => !GLOBAL_TABLES.has(name));
}

describe("workspace scoping (ADR-0003 §1)", () => {
  it("gives every domain table a NOT NULL workspace_id", async () => {
    const tables = await domainTables();
    const scoped = await db().execute<{ table_name: string }>(sql`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'workspace_id' and is_nullable = 'NO'
    `);
    const withColumn = new Set(scoped.rows.map((row) => row.table_name));
    expect(tables.length).toBeGreaterThanOrEqual(16);
    expect(tables.filter((name) => !withColumn.has(name))).toEqual([]);
  });

  it("makes every reference between domain tables carry workspace_id on both sides", async () => {
    const result = await db().execute<{
      name: string;
      target: string;
      source_columns: string[];
      target_columns: string[];
    }>(sql`
      select c.conname as name, dst.relname as target,
        array(select a.attname from unnest(c.conkey) with ordinality k(n, i)
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n
              order by k.i)::text[] as source_columns,
        array(select a.attname from unnest(c.confkey) with ordinality k(n, i)
              join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n
              order by k.i)::text[] as target_columns
      from pg_constraint c
      join pg_class src on src.oid = c.conrelid
      join pg_class dst on dst.oid = c.confrelid
      join pg_namespace ns on ns.oid = src.relnamespace
      where c.contype = 'f' and ns.nspname = 'public'
    `);
    const betweenDomainTables = result.rows.filter((row) => !GLOBAL_TABLES.has(row.target));
    expect(betweenDomainTables.length).toBeGreaterThanOrEqual(13);
    const unscoped = betweenDomainTables.filter(
      (row) => row.source_columns[0] !== "workspace_id" || row.target_columns[0] !== "workspace_id",
    );
    expect(unscoped.map((row) => row.name).sort()).toEqual(ACROSS_WORKSPACES);
  });

  it("rejects a campaign that points at another workspace's track", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const trackInA = await createTrack(workspaceA);
    await expectPgError(
      db()
        .insert(campaign)
        .values({ workspaceId: workspaceB, trackId: trackInA, name: "Leak", linkExpiryDays: 30 }),
      PG_FOREIGN_KEY_VIOLATION,
    );
  });

  it("rejects a release that holds another workspace's track", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const trackInA = await createTrack(workspaceA);
    await expectPgError(createRelease(workspaceB, [trackInA]), PG_FOREIGN_KEY_VIOLATION);
  });

  it("rejects a recipient that points at another workspace's contact", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const contactInA = await createContact(workspaceA);
    const { campaignId } = await createFullTree(workspaceB);
    await expectPgError(
      db()
        .insert(campaignRecipient)
        .values({ workspaceId: workspaceB, campaignId, contactId: contactInA, channel: "email" }),
      PG_FOREIGN_KEY_VIOLATION,
    );
  });
});

describe("deletion", () => {
  it("refuses to delete a contact that a campaign still references", async () => {
    const workspaceId = await createWorkspace();
    const { contactId, recipientId } = await createFullTree(workspaceId);
    await expectPgError(
      db().delete(contact).where(eq(contact.id, contactId)),
      PG_FOREIGN_KEY_VIOLATION,
    );

    // Erasure clears the reference in the same transaction, then deletes.
    await db().transaction(async (tx) => {
      await tx
        .update(campaignRecipient)
        .set({ contactId: null, displayNameSnapshot: null })
        .where(eq(campaignRecipient.id, recipientId));
      await tx.delete(contact).where(eq(contact.id, contactId));
    });
    const [recipient] = await db()
      .select({ contactId: campaignRecipient.contactId })
      .from(campaignRecipient)
      .where(eq(campaignRecipient.id, recipientId));
    expect(recipient).toEqual({ contactId: null });
  });

  it("removes every row of a deleted workspace and nothing of another", async () => {
    const doomed = await createWorkspace("Doomed");
    const kept = await createWorkspace("Kept");
    await createFullTree(doomed);
    await createFullTree(kept);
    const tables = await domainTables();

    const rowsOf = async (workspaceId: string) => {
      const counts: Record<string, number> = {};
      for (const table of tables) {
        const result = await db().execute<{ n: number }>(
          sql`select count(*)::int as n from ${sql.identifier(table)} where workspace_id = ${workspaceId}`,
        );
        counts[table] = result.rows[0]?.n ?? 0;
      }
      return counts;
    };

    const keptBefore = await rowsOf(kept);
    const doomedBefore = await rowsOf(doomed);
    expect(Object.keys(doomedBefore).filter((table) => doomedBefore[table] === 0)).toEqual([]);
    await db().delete(workspace).where(eq(workspace.id, doomed));

    expect(Object.values(await rowsOf(doomed)).reduce((sum, n) => sum + n, 0)).toBe(0);
    expect(await rowsOf(kept)).toEqual(keptBefore);
  });
});

describe("constraints", () => {
  it("records a listening milestone once per session but every download", async () => {
    const workspaceId = await createWorkspace();
    const { sessionId } = await createFullTree(workspaceId);
    await expectPgError(
      db()
        .insert(listenEvent)
        .values({ workspaceId, listenSessionId: sessionId, type: "page_view" }),
      PG_UNIQUE_VIOLATION,
    );
    await db()
      .insert(listenEvent)
      .values([
        { workspaceId, listenSessionId: sessionId, type: "download" },
        { workspaceId, listenSessionId: sessionId, type: "download" },
      ]);
    const [downloads] = await db()
      .select({ n: count() })
      .from(listenEvent)
      .where(and(eq(listenEvent.listenSessionId, sessionId), eq(listenEvent.type, "download")));
    expect(downloads?.n).toBe(2);
  });

  it("keeps a listening token valid when its message is deleted", async () => {
    const workspaceId = await createWorkspace();
    const { messageId, linkId } = await createFullTree(workspaceId);
    await db().delete(message).where(eq(message.id, messageId));
    const tokens = await db()
      .select({ messageId: listenLinkToken.messageId, workspaceId: listenLinkToken.workspaceId })
      .from(listenLinkToken)
      .where(eq(listenLinkToken.listenLinkId, linkId));
    expect(tokens).toEqual([{ messageId: null, workspaceId }]);
  });

  it("allows one primary stream asset per track", async () => {
    const workspaceId = await createWorkspace();
    const { trackId } = await createFullTree(workspaceId);
    const asset = {
      workspaceId,
      trackId,
      kind: "soundcloud_secret" as const,
      urlEncrypted: "v1.placeholder",
      urlDisplay: "soundcloud.com/…",
      isPrimary: true,
    };
    await expectPgError(
      db()
        .insert(trackAsset)
        .values({ ...asset, purpose: "stream" }),
      PG_UNIQUE_VIOLATION,
    );
    await db()
      .insert(trackAsset)
      .values({ ...asset, purpose: "download" });
  });

  it("keeps contact emails unique per workspace, not across workspaces", async () => {
    const workspaceA = await createWorkspace("A");
    const workspaceB = await createWorkspace("B");
    const email = `shared-${randomUUID()}@example.com`;
    await createContact(workspaceA, email);
    await createContact(workspaceB, email);
    await expectPgError(createContact(workspaceA, email), PG_UNIQUE_VIOLATION);
  });

  it("makes a campaign send one track or one release, never both or neither", async () => {
    const workspaceId = await createWorkspace();
    const { trackId, releaseId } = await createFullTree(workspaceId);
    const values = { workspaceId, name: "Promo", linkExpiryDays: 30 };
    await db()
      .insert(campaign)
      .values({ ...values, releaseId });
    await expectPgError(
      db()
        .insert(campaign)
        .values({ ...values, releaseId, trackId }),
      PG_CHECK_VIOLATION,
    );
    await expectPgError(db().insert(campaign).values(values), PG_CHECK_VIOLATION);
  });

  it("records a milestone once per session and track of a release", async () => {
    const workspaceId = await createWorkspace();
    const { sessionId, trackId } = await createFullTree(workspaceId);
    const other = await createTrack(workspaceId, "Other");
    const event = { workspaceId, listenSessionId: sessionId, type: "play_start" } as const;
    await db()
      .insert(listenEvent)
      .values([event, { ...event, trackId }, { ...event, trackId: other }]);
    for (const again of [event, { ...event, trackId }]) {
      await expectPgError(db().insert(listenEvent).values(again), PG_UNIQUE_VIOLATION);
    }
  });

  it("enforces value checks", async () => {
    const workspaceId = await createWorkspace();
    await expectPgError(
      db().insert(contact).values({ workspaceId, name: "No key", email: "x@example.com" }),
      PG_CHECK_VIOLATION,
    );
    await expectPgError(
      db().update(workspace).set({ defaultLinkExpiryDays: 0 }).where(eq(workspace.id, workspaceId)),
      PG_CHECK_VIOLATION,
    );
    // A picture needs a profile, and only SoundCloud's image host is allowed.
    await expectPgError(
      db().insert(contact).values({
        workspaceId,
        name: "No profile",
        soundcloudAvatarUrl: "https://i1.sndcdn.com/avatars-abc-large.jpg",
      }),
      PG_CHECK_VIOLATION,
    );
    await expectPgError(
      db().insert(contact).values({
        workspaceId,
        name: "Wrong host",
        soundcloudUrl: "https://soundcloud.com/wrong-host",
        soundcloudUrlNormalized: "https://soundcloud.com/wrong-host",
        // Would pass if the dots in the check were not escaped.
        soundcloudAvatarUrl: "https://evilsndcdnxcom/avatars-abc-large.jpg",
      }),
      PG_CHECK_VIOLATION,
    );
  });
});

describe("a part of an artist page", () => {
  it("has what its kind needs, and a track of its own workspace", async () => {
    const workspaceId = await createWorkspace();
    await db().insert(artistPage).values({ workspaceId, accent: "#ff5a36" });
    const insert = (part: Partial<typeof artistPagePart.$inferInsert>) =>
      db()
        .insert(artistPagePart)
        .values({ workspaceId, position: 0, kind: "text", ...part });
    const notAllowed: Partial<typeof artistPagePart.$inferInsert>[] = [
      { kind: "link", title: "No address" },
      { kind: "link", title: "Not secure", url: "http://example.com" },
      { kind: "text", title: "A text with a link", url: "https://example.com" },
      { kind: "release", title: "No track" },
      { kind: "booking", title: "No email address" },
      { kind: "shows" },
      { kind: "text", standsOut: true },
      { kind: "text", showFrom: "2026-06-02", hideAfter: "2026-06-01" },
    ];
    for (const part of notAllowed) await expectPgError(insert(part), PG_CHECK_VIOLATION);

    const foreign = await createTrack(await createWorkspace());
    await expectPgError(insert({ kind: "release", trackId: foreign }), PG_FOREIGN_KEY_VIOLATION);
    await insert({ kind: "link", title: "First", url: "https://example.com", standsOut: true });
    await expectPgError(
      insert({ kind: "link", title: "Second", url: "https://example.com", standsOut: true }),
      PG_UNIQUE_VIOLATION,
    );
  });
});
