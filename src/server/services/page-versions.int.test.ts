import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace, expectPgError } from "@tests/integration/fixtures";
import {
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
} from "@tests/integration/listening-fixtures";
import { db } from "@/server/db/client";
import { PG_CHECK_VIOLATION } from "@/server/db/errors";
import {
  campaignRecipient,
  contact,
  feedback,
  message,
  pageVersion,
  workspace,
} from "@/server/db/schema";
import type { ContactRole } from "@/server/domain/contacts/contact-options";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import { MAX_PAGE_VERSIONS, type PageVersionInput } from "@/server/domain/page-versions";
import type { PageWords } from "@/server/domain/page-words";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { listCampaignRecipients } from "@/server/repositories/campaigns";
import { getContactTimeline } from "@/server/repositories/contact-timeline";
import { getFeedback } from "@/server/repositories/listen-links";
import { storeListeningWords } from "@/server/repositories/listening-words";
import { deletePageVersion, listPageVersions } from "@/server/repositories/page-versions";
import { submitFeedback, submitWillPlay } from "./listening";
import { choosePage, savePageVersion } from "./page-versions";
import { pageOfListenToken } from "./page-words";
import { pageForLink } from "./shown-words";
import { buildTrackReport } from "./track-report";

// Fictional data only (CLAUDE.md §9).

const now = new Date();
const DAY_MS = 86_400_000;

const PLAIN = { roles: [], words: {}, asksWillPlay: true, questions: [], hides: [] };
const DJS: PageVersionInput = {
  ...PLAIN,
  name: "DJs",
  roles: ["dj"],
  words: { opening: "For your sets" },
};
const LABELS: PageVersionInput = {
  ...PLAIN,
  name: "Labels",
  roles: ["label"],
  words: { opening: "For your label", comment: "Would you like to sign it?" },
};
const NORMAL: PageWords = { question: "Gonna spin it?", yes: "Spinning it", comment: "Notes" };

const wordsOfListenToken = async (token: string) => (await pageOfListenToken(token)).words;
const wordsForLink = async (...args: Parameters<typeof pageForLink>) =>
  (await pageForLink(...args)).words;
const give = (workspaceId: string, endsAt: Date | null = null) =>
  grantPlan({ workspaceId, plan: "pro", endsAt, note: "Beta tester", grantedBy: null });
const add = async (workspaceId: string, input: PageVersionInput) => {
  const saved = await savePageVersion(workspaceId, null, input, now, false);
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
};
const setRole = (contactId: string, role: ContactRole) =>
  db().update(contact).set({ role }).where(eq(contact.id, contactId));

/** Another person with a link in the same campaign. */
async function personIn(
  first: { workspaceId: string; trackId: string; campaignId: string },
  role: ContactRole,
) {
  const person = await createListenFixture({
    workspaceId: first.workspaceId,
    reuse: { trackId: first.trackId, campaignId: first.campaignId },
  });
  await setRole(person.contactId, role);
  return person;
}

describe("saving page versions", () => {
  it("is refused on Basic, for a new one and for one that was kept", async () => {
    const workspaceId = await createWorkspace();
    expect(await savePageVersion(workspaceId, null, DJS, now, true)).toEqual({
      ok: false,
      error: "plan_needed",
    });
    expect(await listPageVersions(workspaceId)).toEqual([]);
    const id = await add(workspaceId, DJS);
    expect(await savePageVersion(workspaceId, { id, known: DJS }, LABELS, now, true)).toEqual({
      ok: false,
      error: "plan_needed",
    });
    expect(await listPageVersions(workspaceId)).toEqual([{ id, ...DJS }]);
  });

  it("works on Pro, in the order they were added", async () => {
    const workspaceId = await createWorkspace();
    await give(workspaceId);
    const first = await savePageVersion(workspaceId, null, DJS, now, true);
    const second = await savePageVersion(workspaceId, null, LABELS, now, true);
    if (!first.ok || !second.ok) throw new Error("not saved");
    const renamed = { ...DJS, name: "Club DJs" };
    expect(
      await savePageVersion(workspaceId, { id: first.id, known: DJS }, renamed, now, true),
    ).toEqual(first);
    expect(await listPageVersions(workspaceId)).toEqual([
      { id: first.id, ...renamed },
      { id: second.id, ...LABELS },
    ]);
  });

  it("refuses a role that is on another version, until that one gives it up", async () => {
    const workspaceId = await createWorkspace();
    const djs = await add(workspaceId, DJS);
    const both: PageVersionInput = { ...LABELS, roles: ["dj", "label"] };
    const refused = { ok: false, error: "role_taken" };
    expect(await savePageVersion(workspaceId, null, both, now, false)).toEqual(refused);
    const labels = await add(workspaceId, LABELS);
    expect(
      await savePageVersion(workspaceId, { id: labels, known: LABELS }, both, now, false),
    ).toEqual(refused);
    await savePageVersion(workspaceId, { id: djs, known: DJS }, { ...DJS, roles: [] }, now, false);
    expect(
      await savePageVersion(workspaceId, { id: labels, known: LABELS }, both, now, false),
    ).toEqual({
      ok: true,
      id: labels,
    });
  });

  it("lets one of two saves at the same time have the role", async () => {
    const workspaceId = await createWorkspace();
    const saves = await Promise.all(
      ["One", "Two", "Three"].map((name) =>
        savePageVersion(workspaceId, null, { ...DJS, name }, now, false),
      ),
    );
    expect(saves.filter(({ ok }) => ok)).toHaveLength(1);
    expect(await listPageVersions(workspaceId)).toHaveLength(1);
  });

  it("stops at the most a workspace can have", async () => {
    const workspaceId = await createWorkspace();
    for (let index = 0; index < MAX_PAGE_VERSIONS; index += 1) {
      await add(workspaceId, { ...PLAIN, name: `Page ${index}` });
    }
    expect(await savePageVersion(workspaceId, null, DJS, now, false)).toEqual({
      ok: false,
      error: "too_many",
    });
  });

  it("gives the last free place to one of two saves", async () => {
    const workspaceId = await createWorkspace();
    const page = (name: string): PageVersionInput => ({ ...PLAIN, name });
    for (let index = 1; index < MAX_PAGE_VERSIONS; index += 1) {
      await add(workspaceId, page(`Page ${index}`));
    }
    const saves = await Promise.all(
      ["One", "Two"].map((name) => savePageVersion(workspaceId, null, page(name), now, false)),
    );
    expect(saves.filter(({ ok }) => ok)).toHaveLength(1);
    expect(saves).toContainEqual({ ok: false, error: "too_many" });
    expect(await listPageVersions(workspaceId)).toHaveLength(MAX_PAGE_VERSIONS);
  });

  it("does not replace words saved since the editor loaded them, until it has seen them", async () => {
    const workspaceId = await createWorkspace();
    const id = await add(workspaceId, DJS);
    const save = (known: PageVersionInput, input: PageVersionInput) =>
      savePageVersion(workspaceId, { id, known }, input, now, false);
    const newer = { ...DJS, words: { opening: "Newer" } };
    const mine = { ...DJS, words: { opening: "Mine" } };
    expect(await save(DJS, newer)).toEqual({ ok: true, id });
    // The answer got lost and the same press comes again: nothing to ask.
    expect(await save(DJS, newer)).toEqual({ ok: true, id });
    expect(await save(DJS, mine)).toEqual({
      ok: false,
      error: "changed_elsewhere",
      saved: { id, ...newer },
    });
    expect(await listPageVersions(workspaceId)).toEqual([{ id, ...newer }]);
    expect(await save(newer, mine)).toEqual({ ok: true, id });
    expect(await listPageVersions(workspaceId)).toEqual([{ id, ...mine }]);
    await deletePageVersion(workspaceId, id);
    expect(await save(mine, DJS)).toEqual({ ok: false, error: "not_found" });
  });

  it("never touches or shows another workspace's versions", async () => {
    const [mine, other] = [await createWorkspace("A"), await createWorkspace("B")];
    const id = await add(mine, DJS);
    expect(await savePageVersion(other, { id, known: DJS }, LABELS, now, false)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await deletePageVersion(other, id)).toBe(false);
    expect(await listPageVersions(other)).toEqual([]);
    // The same role in two workspaces is no clash.
    await add(other, { ...DJS, words: { opening: "From B" } });
    expect(await listPageVersions(mine)).toEqual([{ id, ...DJS }]);

    const link = await createListenFixture({ workspaceId: mine });
    await setRole(link.contactId, "dj");
    expect(await wordsOfListenToken(link.token)).toEqual({ opening: "For your sets" });
    // A link asked for with the wrong workspace has no person, so no version.
    expect(await wordsForLink({ workspaceId: other, id: link.linkId }, now, false)).toEqual({});
  });

  it("is checked by the database too", async () => {
    const workspaceId = await createWorkspace();
    for (const wrong of [{ name: "" }, { words: ["x"] as unknown as PageVersionInput["words"] }]) {
      await expectPgError(
        db()
          .insert(pageVersion)
          .values({ workspaceId, name: "DJs", position: 1, ...wrong }),
        PG_CHECK_VIOLATION,
      );
    }
  });
});

describe("which words a person gets", () => {
  it("follows the role: a DJ and a label in one campaign, and everyone else the normal page", async () => {
    const dj = await createListenFixture({});
    await setRole(dj.contactId, "dj");
    const label = await personIn(dj, "label");
    const other = await personIn(dj, "other");
    await storeListeningWords(db(), dj.workspaceId, NORMAL);
    await add(dj.workspaceId, DJS);
    const labels = await add(dj.workspaceId, LABELS);
    expect(await wordsOfListenToken(dj.token)).toEqual({
      opening: "For your sets",
      comment: "Notes",
    });
    expect(await wordsOfListenToken(label.token)).toEqual(LABELS.words);
    expect(await wordsOfListenToken(other.token)).toEqual(NORMAL);

    // The role on the contact is what counts, also on a link already sent.
    await setRole(dj.contactId, "producer");
    expect(await wordsForLink({ workspaceId: dj.workspaceId, id: dj.linkId })).toEqual(NORMAL);
    await deletePageVersion(dj.workspaceId, labels);
    expect(await wordsForLink({ workspaceId: dj.workspaceId, id: label.linkId })).toEqual(NORMAL);
  });

  it("is the normal page on a release", async () => {
    const release = await createReleaseFixture();
    await setRole(release.contactId, "dj");
    await storeListeningWords(db(), release.workspaceId, NORMAL);
    await add(release.workspaceId, DJS);
    expect(await wordsOfListenToken(release.token)).toEqual(NORMAL);
  });

  it("is the usual page for closed links, whoever they were for", async () => {
    for (const state of ["revoked", "expired"] as const) {
      const closed = await createListenFixture({ state });
      await setRole(closed.contactId, "dj");
      await add(closed.workspaceId, DJS);
      expect(await wordsOfListenToken(closed.token)).toEqual({});
    }
  });

  it("goes back to the normal page when the plan ends, and returns with it", async () => {
    const dj = await createListenFixture({});
    const link = { workspaceId: dj.workspaceId, id: dj.linkId };
    await setRole(dj.contactId, "dj");
    const endsAt = new Date(now.getTime() + DAY_MS);
    await give(dj.workspaceId, endsAt);
    await savePageVersion(dj.workspaceId, null, DJS, now, true);
    expect(await wordsForLink(link, now, true)).toEqual(DJS.words);
    expect(await wordsForLink(link, endsAt, true)).toEqual({});
    await revokeGrant(dj.workspaceId);
    expect(await wordsForLink(link, now, true)).toEqual({});
    expect(await listPageVersions(dj.workspaceId)).toHaveLength(1);
    await give(dj.workspaceId);
    expect(await wordsForLink(link, now, true)).toEqual(DJS.words);
  });

  it("never holds a play question, not even one written in the database", async () => {
    const label = await createListenFixture({});
    await setRole(label.contactId, "label");
    await storeListeningWords(db(), label.workspaceId, NORMAL);
    await db()
      .insert(pageVersion)
      .values({
        workspaceId: label.workspaceId,
        name: "Labels",
        roles: ["label"],
        words: { question: "Would you like to sign it?" } as PageVersionInput["words"],
        position: 1,
      });
    expect(await wordsOfListenToken(label.token)).toEqual({ comment: "Notes" });
  });
});

describe("the numbers", () => {
  it("count answers and stars given on a version page like those from the normal page", async () => {
    const label = await createListenFixture({});
    const { workspaceId, campaignId } = label;
    await setRole(label.contactId, "label");
    const other = await personIn(label, "other");
    await add(workspaceId, LABELS);
    const headers = browserHeaders();
    for (const [{ token }, willPlay, rating] of [
      [label, "yes", "2"],
      [other, "no", "5"],
    ] as const) {
      const request = { token, signedSessionId: null, headers };
      expect(await submitWillPlay({ ...request, willPlay })).toMatchObject({ ok: true });
      const answer = feedbackInputSchema.parse({ rating });
      expect(await submitFeedback({ ...request, feedback: answer })).toMatchObject({ ok: true });
    }
    await db()
      .insert(message)
      .values(
        [label, other].map(({ recipientId }) => ({
          workspaceId,
          campaignRecipientId: recipientId,
          state: "sent" as const,
          sentAt: now,
        })),
      );
    const rows = (await getCampaignReport(workspaceId, campaignId))?.messages ?? [];
    expect(rows.map((row) => [row.feedbackWillPlay, row.feedbackRating]).toSorted()).toEqual([
      ["no", 5],
      ["yes", 2],
    ]);
    const report = await buildTrackReport(workspaceId, label.trackId);
    expect(report?.summary).toMatchObject({ rated: 2, averageRating: 3.5 });
  });

  it("are the same before and after versions exist", async () => {
    const dj = await createListenFixture({});
    const { workspaceId, campaignId } = dj;
    await setRole(dj.contactId, "dj");
    const label = await personIn(dj, "label");
    const answers = [
      { ...dj, willPlay: "yes" as const },
      { ...label, willPlay: "no" as const },
    ];
    for (const { token, willPlay } of answers) {
      const headers = browserHeaders();
      const saved = await submitWillPlay({ token, willPlay, signedSessionId: null, headers });
      expect(saved.ok).toBe(true);
    }
    const stored = () => db().select().from(feedback).where(eq(feedback.workspaceId, workspaceId));
    const [rows, report] = [await stored(), await getCampaignReport(workspaceId, campaignId)];
    expect(rows.map(({ willPlay }) => willPlay).toSorted()).toEqual(["no", "yes"]);

    await add(workspaceId, DJS);
    await add(workspaceId, LABELS);
    expect(await stored()).toEqual(rows);
    expect(await getCampaignReport(workspaceId, campaignId)).toEqual(report);
  });
});

describe("the question a comment answered", () => {
  /** A label whose page asks its own question, and a way to send feedback from that page. */
  async function labelPage() {
    const label = await createListenFixture({});
    await setRole(label.contactId, "label");
    const id = await add(label.workspaceId, LABELS);
    const send = (input: Record<string, string>, shownQuestion?: string) =>
      submitFeedback({
        token: label.token,
        feedback: feedbackInputSchema.parse(input),
        shownQuestion,
        signedSessionId: null,
        headers: browserHeaders(),
      });
    const ask = (known: PageVersionInput, comment: string) =>
      savePageVersion(
        label.workspaceId,
        { id, known },
        { ...LABELS, words: { comment } },
        now,
        false,
      );
    const saved = () => getFeedback(label.workspaceId, label.linkId);
    return { ...label, send, ask, saved };
  }
  const SIGN = "Would you like to sign it?";
  const REMIX = "Would you remix it?";

  it("is the one on their page, also in their history after the words changed", async () => {
    const { workspaceId, contactId, send, ask, saved } = await labelPage();
    expect(await send({ comment: "Yes", preferredVersion: "Dub Mix" }, SIGN)).toMatchObject({
      ok: true,
    });
    expect((await ask(LABELS, REMIX)).ok).toBe(true);
    expect(
      (await getContactTimeline(workspaceId, contactId)).find(({ kind }) => kind === "feedback"),
    ).toMatchObject({ comment: "Yes", commentQuestion: SIGN, preferredVersion: "Dub Mix" });

    // Their page still asks it, so changing the answer or the stars keeps the two together.
    expect(await send({ comment: "Yes, call me", rating: "5" }, SIGN)).toMatchObject({ ok: true });
    expect(await saved()).toMatchObject({ comment: "Yes, call me", commentQuestion: SIGN });
    // Without the comment the question goes too, and the next one answers the new question.
    expect(await send({ rating: "5" }, SIGN)).toMatchObject({ ok: true });
    expect(await saved()).toMatchObject({ comment: null, commentQuestion: null });
    expect(await send({ comment: "Sure" }, REMIX)).toMatchObject({ ok: true });
    expect(await saved()).toMatchObject({ comment: "Sure", commentQuestion: REMIX });
  });

  it("is never what the browser says, and nothing is saved when the words changed", async () => {
    const { send, ask, saved } = await labelPage();
    const refused = { ok: false, error: "questionChanged" };
    expect(await send({ comment: "Yes" }, "Can I have your money?")).toEqual(refused);
    await ask(LABELS, REMIX);
    expect(await send({ comment: "Yes" }, SIGN)).toEqual(refused);
    expect(await saved()).toBeNull();
    // Stars alone answer no comment question.
    expect(await send({ rating: "4" }, SIGN)).toMatchObject({ ok: true });
  });

  it("is LinkTrack's own text on a page with no own words, and unknown for older feedback", async () => {
    const plain = await createListenFixture({});
    const send = (comment: string) =>
      submitFeedback({
        token: plain.token,
        feedback: feedbackInputSchema.parse({ comment }),
        shownQuestion: "Comment",
        signedSessionId: null,
        headers: browserHeaders(),
      });
    const saved = () => getFeedback(plain.workspaceId, plain.linkId);
    await db()
      .insert(feedback)
      .values({ workspaceId: plain.workspaceId, listenLinkId: plain.linkId, comment: "Lovely" });
    expect(await send("Lovely")).toMatchObject({ ok: true });
    expect(await saved()).toMatchObject({ comment: "Lovely", commentQuestion: null });
    expect(await send("Lovely, and loud")).toMatchObject({ ok: true });
    expect(await saved()).toMatchObject({ commentQuestion: "Comment" });
  });
});

describe("a page picked for one person", () => {
  const PAGE_HIDES: PageVersionInput = { ...LABELS, hides: ["highlight", "about"] };

  /** The entry of a link's person in the campaign. */
  const entryOf = async (contactId: string) => {
    const [row] = await db()
      .select({ id: campaignRecipient.id })
      .from(campaignRecipient)
      .where(eq(campaignRecipient.contactId, contactId));
    if (!row) throw new Error("no recipient");
    return row.id;
  };
  const pageOf = async (fixture: { token: string }) =>
    (await pageOfListenToken(fixture.token)).words;

  it("wins over the role, for that person only, and goes back to the role", async () => {
    const dj = await createListenFixture();
    const { workspaceId, campaignId } = dj;
    await setRole(dj.contactId, "dj");
    const other = await personIn(dj, "dj");
    await give(workspaceId);
    await add(workspaceId, DJS);
    const labels = await add(workspaceId, PAGE_HIDES);
    const entry = await entryOf(dj.contactId);
    // Review lists messages, and the fixture has only the link.
    await db().insert(message).values({ workspaceId, campaignRecipientId: entry });

    expect(await choosePage(workspaceId, entry, { kind: "version", id: labels }, now, true)).toBe(
      true,
    );
    expect(await pageForLink({ workspaceId, id: dj.linkId }, now, true)).toMatchObject({
      words: { opening: "For your label" },
      hides: ["highlight", "about"],
    });
    expect((await wordsForLink({ workspaceId, id: other.linkId }, now, true)).opening).toBe(
      "For your sets",
    );
    const choices = async () =>
      new Map(
        (await listCampaignRecipients(workspaceId, campaignId)).map((row) => [
          row.recipientId,
          [row.role, row.pageChoice],
        ]),
      );
    expect((await choices()).get(entry)).toEqual(["dj", { kind: "version", id: labels }]);

    expect(await choosePage(workspaceId, entry, { kind: "normal" }, now, true)).toBe(true);
    expect((await choices()).get(entry)).toEqual(["dj", { kind: "normal" }]);
    expect(await pageOf(dj)).toEqual({});
    expect(await choosePage(workspaceId, entry, { kind: "role" }, now, true)).toBe(true);
    expect((await pageOf(dj)).opening).toBe("For your sets");
  });

  it("follows the role again when the version is deleted, and goes with the workspace", async () => {
    const dj = await createListenFixture();
    const { workspaceId } = dj;
    await setRole(dj.contactId, "dj");
    await give(workspaceId);
    await add(workspaceId, DJS);
    const labels = await add(workspaceId, LABELS);
    const entry = await entryOf(dj.contactId);
    await choosePage(workspaceId, entry, { kind: "version", id: labels }, now, true);
    expect(await deletePageVersion(workspaceId, labels)).toBe(true);
    expect(await deletePageVersion(workspaceId, labels)).toBe(false);
    expect((await pageOf(dj)).opening).toBe("For your sets");
    expect(await choosePage(workspaceId, entry, { kind: "version", id: labels }, now, true)).toBe(
      false,
    );

    const again = await add(workspaceId, LABELS);
    await choosePage(workspaceId, entry, { kind: "version", id: again }, now, true);
    await db().delete(workspace).where(eq(workspace.id, workspaceId));
    expect(await listPageVersions(workspaceId)).toEqual([]);
  });

  it("needs the plan, and stops and comes back with it", async () => {
    const dj = await createListenFixture();
    const { workspaceId } = dj;
    const entry = await entryOf(dj.contactId);
    expect(await choosePage(workspaceId, entry, { kind: "normal" }, now, true)).toBe(false);
    await give(workspaceId);
    const labels = await add(workspaceId, LABELS);
    await choosePage(workspaceId, entry, { kind: "version", id: labels }, now, true);
    await revokeGrant(workspaceId);
    expect((await wordsForLink({ workspaceId, id: dj.linkId }, now, true)).opening).toBeUndefined();
    // Taking a choice off is open to every plan.
    expect(await choosePage(workspaceId, entry, { kind: "role" }, now, true)).toBe(true);
  });

  it("refuses people and versions of another workspace, and releases", async () => {
    const mine = await createListenFixture();
    const theirs = await createListenFixture();
    await give(mine.workspaceId);
    await give(theirs.workspaceId);
    const myVersion = await add(mine.workspaceId, LABELS);
    const theirVersion = await add(theirs.workspaceId, LABELS);
    const entry = await entryOf(mine.contactId);
    const choose = (workspaceId: string, recipientId: string, id: string) =>
      choosePage(workspaceId, recipientId, { kind: "version", id }, now, true);
    expect(await choose(mine.workspaceId, entry, theirVersion)).toBe(false);
    expect(await choose(theirs.workspaceId, entry, theirVersion)).toBe(false);
    expect(await choose(mine.workspaceId, await entryOf(theirs.contactId), myVersion)).toBe(false);

    const release = await createReleaseFixture({ workspaceId: mine.workspaceId });
    expect(await choose(mine.workspaceId, await entryOf(release.contactId), myVersion)).toBe(false);
  });
});
