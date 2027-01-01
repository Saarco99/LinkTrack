import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import {
  adminAuditEvent,
  artistPage,
  artistPagePart,
  artistPageReport,
  artistProfile,
} from "@/server/db/schema";
import {
  REPORTS_A_PAGE_AND_DAY,
  REPORTS_A_VISITOR,
  type PageReportInput,
} from "@/server/domain/artist-page/reports";
import type { ArtistPageMode } from "@/server/domain/artist-page/mode";
import { claimAddress } from "@/server/repositories/artist-pages";
import { loadPageEditor, savePage, turnPage } from "./artist-page-editor";
import {
  bringPageBack,
  deleteOldPageReports,
  findReportablePage,
  keepPage,
  listReportedPages,
  reportPage,
  takePageDown,
} from "./artist-page-reports";
import { findArtistPage, findPageForAdmin, takenDownPicture } from "./artist-pages";

const mode = vi.hoisted(() => ({ now: "open" as ArtistPageMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), ARTIST_PAGES: mode.now }) };
});
beforeEach(() => {
  mode.now = "open";
});

const confirmed = { emailVerified: true };
const report = (more: Partial<PageReportInput> = {}): PageReportInput => ({
  reason: "pretends",
  words: "I am the real one",
  email: null,
  ...more,
});
/** Somebody else every time. */
const visitor = () => randomUUID();

async function createPage() {
  const artist = await createArtist();
  const { workspaceId } = artist;
  const address = `a${randomUUID().slice(0, 12)}`;
  await db()
    .insert(artistProfile)
    .values({ workspaceId, displayName: "Nova Lights", bio: "Techno", links: {} })
    .onConflictDoUpdate({ target: artistProfile.workspaceId, set: { displayName: "Nova Lights" } });
  expect(await claimAddress(workspaceId, address, new Date())).toBe("ok");
  await turnPage(workspaceId, true, confirmed);
  return { ...artist, address };
}
const admin = async () => (await createArtist()).userId;
const reportsOf = (workspaceId: string) =>
  db().select().from(artistPageReport).where(eq(artistPageReport.workspaceId, workspaceId));
const auditOf = (workspaceId: string) =>
  db()
    .select({
      action: adminAuditEvent.action,
      note: adminAuditEvent.note,
      details: adminAuditEvent.details,
      actor: adminAuditEvent.actorUserId,
    })
    .from(adminAuditEvent)
    .where(eq(adminAuditEvent.targetId, workspaceId))
    .orderBy(adminAuditEvent.createdAt);
async function listed(workspaceId: string, waiting: boolean) {
  for (let page = 1; ; page++) {
    const { pages, hasMore } = await listReportedPages({ waiting, page });
    const found = pages.find((one) => one.workspaceId === workspaceId);
    if (found || !hasMore) return found;
  }
}

describe("a report", () => {
  it("is kept with its words and nothing about who sent it", async () => {
    const { workspaceId, address } = await createPage();
    expect(await findReportablePage(address)).toEqual({
      kind: "page",
      workspaceId,
      name: "Nova Lights",
    });
    expect(await reportPage(workspaceId, report({ email: "mara@example.com" }), "192.0.2.1")).toBe(
      "ok",
    );
    const [kept] = await reportsOf(workspaceId);
    expect(kept).toMatchObject({
      reason: "pretends",
      words: "I am the real one",
      email: "mara@example.com",
      decision: null,
    });
    expect(JSON.stringify(kept)).not.toContain("192.0.2.1");
  });

  it("is not taken for a page that visitors do not find", async () => {
    const { workspaceId, address } = await createPage();
    expect(await findReportablePage(`x${address}`)).toBeNull();
    await turnPage(workspaceId, false, confirmed);
    expect(await findReportablePage(address)).toBeNull();
    expect(await reportPage(workspaceId, report(), visitor())).toBe("gone");
    await turnPage(workspaceId, true, confirmed);
    mode.now = "off";
    expect(await findReportablePage(address)).toBeNull();
    expect(await reportPage(workspaceId, report(), visitor())).toBe("gone");
    expect(await reportsOf(workspaceId)).toHaveLength(0);
  });

  it("is one of a few that one visitor can send in an hour, over all pages", async () => {
    const pages = [await createPage(), await createPage()];
    const who = visitor();
    for (let sent = 0; sent < REPORTS_A_VISITOR.limit; sent++) {
      expect(await reportPage(pages[sent % 2]!.workspaceId, report(), who)).toBe("ok");
    }
    expect(await reportPage(pages[0]!.workspaceId, report(), who)).toBe("tooMany");
    expect(await reportPage(pages[0]!.workspaceId, report(), visitor())).toBe("ok");
  });

  it("is one of a few that one page gets in a day, also when all come at once", async () => {
    const { workspaceId } = await createPage();
    const answers = await Promise.all(
      Array.from({ length: REPORTS_A_PAGE_AND_DAY + 5 }, () =>
        reportPage(workspaceId, report(), visitor()),
      ),
    );
    expect(answers.filter((answer) => answer === "tooMany")).toHaveLength(5);
    expect(await reportsOf(workspaceId)).toHaveLength(REPORTS_A_PAGE_AND_DAY);
    // Closing them makes no room on the same day.
    await keepPage({ workspaceId, adminUserId: await admin() });
    expect(await reportPage(workspaceId, report(), visitor())).toBe("tooMany");
  });

  it("is forgotten after its time", async () => {
    const [waiting, decided] = [await createPage(), await createPage()];
    await reportPage(waiting.workspaceId, report(), visitor());
    await reportPage(decided.workspaceId, report(), visitor());
    await keepPage({ workspaceId: decided.workspaceId, adminUserId: await admin() });
    const daysLater = (days: number) => new Date(Date.now() + days * 86_400_000);

    await deleteOldPageReports(daysLater(89));
    expect(await reportsOf(decided.workspaceId)).toHaveLength(1);
    await deleteOldPageReports(daysLater(91));
    expect(await reportsOf(decided.workspaceId)).toHaveLength(0);
    expect(await reportsOf(waiting.workspaceId)).toHaveLength(1);
    await deleteOldPageReports(daysLater(366));
    expect(await reportsOf(waiting.workspaceId)).toHaveLength(0);
  });
});

describe("an admin", () => {
  it("takes a page down, which answers its reports, and brings it back", async () => {
    const { workspaceId, address, userId } = await createPage();
    const adminUserId = await admin();
    await reportPage(workspaceId, report(), visitor());
    await reportPage(workspaceId, report({ reason: "illegal", words: null }), visitor());
    expect(await listed(workspaceId, true)).toMatchObject({
      address,
      name: "Nova Lights",
      owner: { userId },
      state: "shown",
      openReports: 2,
    });
    expect(await findPageForAdmin(workspaceId)).toBeNull();

    const reason = "This name belongs to somebody else.";
    expect(await takePageDown({ workspaceId, adminUserId, reason })).toBe(true);
    // Visitors get what they get for an address that nobody has.
    expect(await findArtistPage(address)).toBeNull();
    expect(await findReportablePage(address)).toBeNull();
    expect(await reportPage(workspaceId, report(), visitor())).toBe("gone");
    expect(await listed(workspaceId, true)).toBeUndefined();
    expect(await listed(workspaceId, false)).toMatchObject({
      state: "takenDown",
      takenDownReason: reason,
      reports: [{ decision: "taken_down" }, { decision: "taken_down" }],
    });
    expect((await findPageForAdmin(workspaceId))?.view.name).toBe("Nova Lights");

    // A second admin was too late, and their reason is not kept.
    expect(await takePageDown({ workspaceId, adminUserId, reason: "Another one" })).toBe(false);
    await keepPage({ workspaceId, adminUserId });

    await bringPageBack({ workspaceId, adminUserId });
    await bringPageBack({ workspaceId, adminUserId });
    expect((await findArtistPage(address))?.kind).toBe("page");
    expect(await findPageForAdmin(workspaceId)).toBeNull();
    expect(await auditOf(workspaceId)).toEqual([
      {
        action: "artist_page_taken_down",
        note: reason,
        details: { address, reports: 2 },
        actor: adminUserId,
      },
      {
        action: "artist_page_brought_back",
        note: null,
        details: { address },
        actor: adminUserId,
      },
    ]);
  });

  it("closes the reports of a page that is fine, and it stays", async () => {
    const { workspaceId, address } = await createPage();
    const adminUserId = await admin();
    await reportPage(workspaceId, report(), visitor());
    await keepPage({ workspaceId, adminUserId });
    await keepPage({ workspaceId, adminUserId });
    expect((await findArtistPage(address))?.kind).toBe("page");
    expect(await listed(workspaceId, false)).toMatchObject({
      state: "shown",
      reports: [{ decision: "kept" }],
    });
    expect((await auditOf(workspaceId)).map((one) => one.action)).toEqual([
      "artist_page_reports_closed",
    ]);
  });

  it("finds a page that is down also after its reports are gone", async () => {
    const { workspaceId } = await createPage();
    await takePageDown({ workspaceId, adminUserId: await admin(), reason: "Not theirs" });
    expect(await reportsOf(workspaceId)).toHaveLength(0);
    expect(await listed(workspaceId, false)).toMatchObject({ state: "takenDown", reports: [] });
  });

  it("gets the pictures of a page that is down, and only then", async () => {
    const { workspaceId } = await createPage();
    const [part] = await db()
      .insert(artistPagePart)
      .values({
        workspaceId,
        kind: "link",
        position: 0,
        title: "Shop",
        url: "https://example.com/",
        pictureId: "made-up-id",
        pictureStorageKey: `${workspaceId}/${randomUUID()}.webp`,
        pictureContentType: "image/webp",
        pictureSizeBytes: 3,
      })
      .returning({ id: artistPagePart.id });
    expect((await takenDownPicture(workspaceId, part!.id)).status).toBe(404);
    await takePageDown({ workspaceId, adminUserId: await admin(), reason: "Not theirs" });
    const page = await findPageForAdmin(workspaceId);
    expect(page?.view.parts).toMatchObject([
      { picture: `/admin/artist-pages/${workspaceId}/picture/${part!.id}?v=made-up-id` },
    ]);
  });
});

describe("the artist of a page that was taken down", () => {
  it("reads why, goes on editing, and cannot turn it on or off", async () => {
    const { workspaceId, address } = await createPage();
    const before = await loadPageEditor(workspaceId, new Date());
    await takePageDown({ workspaceId, adminUserId: await admin(), reason: "Not theirs" });
    const editor = await loadPageEditor(workspaceId, new Date());
    expect(editor?.page).toMatchObject({ takenDownReason: "Not theirs" });
    // What was open in the editor can still be saved.
    expect(editor?.page.version).toBe(before?.page.version);
    for (const isOn of [true, false]) {
      expect(await turnPage(workspaceId, isOn, confirmed)).toEqual({
        ok: false,
        error: "takenDown",
      });
    }
    const saved = await savePage(
      workspaceId,
      {
        version: editor!.page.version,
        look: "headliner",
        accent: editor!.page.accent,
        parts: [],
      },
      new Map(),
    );
    expect(saved.ok).toBe(true);
    expect(await findArtistPage(address)).toBeNull();
    const [row] = await db()
      .select({ isOn: artistPage.isOn })
      .from(artistPage)
      .where(eq(artistPage.workspaceId, workspaceId));
    expect(row?.isOn).toBe(true);
  });
});
