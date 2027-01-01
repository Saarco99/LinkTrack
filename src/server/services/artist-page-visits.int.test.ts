import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { artistPage, artistPageDay, user, workspace } from "@/server/db/schema";
import type { ArtistPageMode } from "@/server/domain/artist-page/mode";
import {
  claimAddress,
  deleteOldPageDays,
  readPageNumbers,
} from "@/server/repositories/artist-pages";
import { addTester, setTesterFeature } from "@/server/repositories/testers";
import { countPageVisit } from "./artist-page-visits";

const mode = vi.hoisted(() => ({ now: "open" as ArtistPageMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), ARTIST_PAGES: mode.now }) };
});
beforeEach(() => {
  mode.now = "open";
});

const now = new Date("2026-06-01T20:30:00Z");
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148 Safari/604.1";
const COMPUTER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/150.0";

async function createPage({ timeZone = "UTC" } = {}) {
  const artist = await createArtist();
  const { workspaceId } = artist;
  const address = `a${randomUUID().slice(0, 12)}`;
  await db().update(workspace).set({ timezone: timeZone }).where(eq(workspace.id, workspaceId));
  await claimAddress(workspaceId, address, now);
  await change(workspaceId, { isOn: true, wasOn: true });
  return { ...artist, address };
}
const change = (workspaceId: string, values: Partial<typeof artistPage.$inferInsert>) =>
  db().update(artistPage).set(values).where(eq(artistPage.workspaceId, workspaceId));
const visit = (
  address: string,
  other: Partial<Parameters<typeof countPageVisit>[0]> = {},
  at = now,
) =>
  countPageVisit(
    { address, ip: "203.0.113.9", userAgent: PHONE, ownWorkspaceId: null, ...other },
    at,
  );
const days = async (workspaceId: string) =>
  Object.fromEntries(
    (await db().select().from(artistPageDay).where(eq(artistPageDay.workspaceId, workspaceId)))
      .sort((a, b) => a.day.localeCompare(b.day))
      .map(({ day, visitors }) => [day, visitors]),
  );

describe("the visitors of an artist page", () => {
  it("are counted once a day, and the days are the artist's", async () => {
    // 20:30 in UTC is 23:30 there.
    const { workspaceId, address } = await createPage({ timeZone: "Asia/Jerusalem" });
    await visit(address);
    await visit(address);
    await visit(address, { userAgent: COMPUTER });
    await visit(address, { ip: "203.0.113.10" });
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 3 });
    await visit(address, {}, new Date("2026-06-01T20:59:59Z"));
    await visit(address, {}, new Date("2026-06-01T21:00:00Z"));
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 3, "2026-06-02": 1 });
  });

  it("are all counted when they come at the same moment", async () => {
    const { workspaceId, address } = await createPage();
    await Promise.all(
      Array.from({ length: 20 }, (_, index) => visit(address, { ip: `198.51.100.${index + 1}` })),
    );
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 20 });
  });

  it("are not programs, not the artist, and nobody without an address", async () => {
    const { workspaceId, address } = await createPage();
    await visit(address, { userAgent: "WhatsApp/2.24" });
    await visit(address, { userAgent: null });
    await visit(address, { ownWorkspaceId: workspaceId });
    await visit(address, { ip: null });
    expect(await days(workspaceId)).toEqual({});
    await visit(address, { ownWorkspaceId: randomUUID() });
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 1 });
  });

  it("are none while nobody can see the page", async () => {
    const { workspaceId, userId, address } = await createPage();
    const isHidden = async () => {
      await visit(address);
      expect(await days(workspaceId)).toEqual({});
    };
    await change(workspaceId, { isOn: false });
    await isHidden();
    await change(workspaceId, { isOn: true, takenDownAt: now, takenDownReason: "Why" });
    await isHidden();
    await change(workspaceId, { takenDownAt: null, takenDownReason: null });
    mode.now = "off";
    await isHidden();
    mode.now = "testers";
    await isHidden();
    // On the list for something else, and then for the page. Not an admin.
    const [account] = await db()
      .update(user)
      .set({ emailVerified: false })
      .where(eq(user.id, userId))
      .returning({ email: user.email });
    const tester = { email: account!.email, adminUserId: userId };
    await addTester({ ...tester, features: ["pool"] });
    await isHidden();
    await db().update(user).set({ emailVerified: true }).where(eq(user.id, userId));
    await isHidden();
    await db().update(user).set({ emailVerified: false }).where(eq(user.id, userId));
    await addTester({ ...tester, features: ["artistPages"] });
    await isHidden();
    await db().update(user).set({ emailVerified: true }).where(eq(user.id, userId));
    await visit(address);
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 1 });
    await setTesterFeature({ ...tester, feature: "artistPages", isOn: false });
    await visit(address, { ip: "203.0.113.10" });
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 1 });
    await db().update(user).set({ platformRole: "admin" }).where(eq(user.id, userId));
    await visit(address, { ip: "203.0.113.10" });
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 2 });
    await expect(visit("nobody-has-this")).resolves.toBeUndefined();
    await expect(visit("../dashboard")).resolves.toBeUndefined();
  });

  it("are shown to the artist for today and for 28 days", async () => {
    const { workspaceId } = await createPage();
    const other = await createPage();
    const none = { today: 0, month: 0 };
    expect(await readPageNumbers(workspaceId, "2026-06-28")).toEqual({
      visitors: none,
      plays: none,
    });
    await db()
      .insert(artistPageDay)
      .values([
        { workspaceId, day: "2026-05-31", visitors: 1000 },
        { workspaceId, day: "2026-06-01", visitors: 100, plays: 7 },
        { workspaceId, day: "2026-06-27", visitors: 20 },
        { workspaceId, day: "2026-06-28", visitors: 3, plays: 1 },
        { workspaceId: other.workspaceId, day: "2026-06-28", visitors: 5000 },
      ]);
    expect(await readPageNumbers(workspaceId, "2026-06-28")).toEqual({
      visitors: { today: 3, month: 123 },
      plays: { today: 1, month: 8 },
    });
  });

  it("leave a number for 400 days", async () => {
    const { workspaceId, address } = await createPage();
    await visit(address);
    await deleteOldPageDays(new Date(now.getTime() + 400 * 86_400_000));
    expect(await days(workspaceId)).toEqual({ "2026-06-01": 1 });
    await deleteOldPageDays(new Date(now.getTime() + 401 * 86_400_000));
    expect(await days(workspaceId)).toEqual({});
  });
});
