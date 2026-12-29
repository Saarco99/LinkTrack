import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace, expectPgError } from "@tests/integration/fixtures";
import {
  browserHeaders,
  createListenFixture,
  createReleaseFixture,
  memberHeaders,
} from "@tests/integration/listening-fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import { PG_CHECK_VIOLATION, PG_FOREIGN_KEY_VIOLATION } from "@/server/db/errors";
import {
  contact,
  feedback,
  feedbackAnswer,
  listenLink,
  message,
  pageVersion,
} from "@/server/db/schema";
import type { ContactRole } from "@/server/domain/contacts/contact-options";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import type { OwnAnswer, SentAnswer } from "@/server/domain/page-questions";
import { normalPage, type PageVersionInput } from "@/server/domain/page-versions";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { getContactTimeline } from "@/server/repositories/contact-timeline";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { eraseContact } from "@/server/repositories/contacts";
import { getFeedback } from "@/server/repositories/listen-links";
import { listOwnAnswers } from "@/server/repositories/own-answers";
import { deletePageVersion, listPageVersions } from "@/server/repositories/page-versions";
import { listWillPlaySuggestions } from "@/server/repositories/support-log";
import { loadListeningPage, submitFeedback, submitOwnAnswer, submitWillPlay } from "./listening";
import { savePageVersion } from "./page-versions";
import { pageOfListenToken } from "./page-words";
import { pageForLink } from "./shown-words";
import { buildTrackReport } from "./track-report";

// Fictional data only (CLAUDE.md §9).

const now = new Date();
const SIGN = "Would you like to sign it?";
const CHANGE = "What would you change?";
const WHEN = "When could you release it?";
const LABELS: PageVersionInput = {
  name: "Labels",
  roles: ["label"],
  words: { opening: "For your label" },
  asksWillPlay: false,
  questions: [
    { kind: "yes_maybe_no", text: SIGN },
    { kind: "short_text", text: CHANGE },
    { kind: "choose_one", text: WHEN, choices: ["This year", "Next year"] },
  ],
  hides: [],
};
const DJS: PageVersionInput = {
  name: "DJs",
  roles: ["dj"],
  words: {},
  asksWillPlay: true,
  questions: [],
  hides: [],
};
const refused = { ok: false, error: "questionChanged" };

const setRole = (contactId: string, role: ContactRole) =>
  db().update(contact).set({ role }).where(eq(contact.id, contactId));
const own = (kind: OwnAnswer["kind"], question: string, answer: string): OwnAnswer => ({
  kind,
  question,
  answer,
});

/** What one person can do on their page. */
const visitor = (token: string) => {
  const request = { token, signedSessionId: null, headers: browserHeaders() };
  return {
    press: (question: string, answer: string) =>
      submitOwnAnswer({ ...request, sent: { question, answer } }),
    send: (input: Record<string, string>, ownAnswers?: SentAnswer[]) =>
      submitFeedback({
        ...request,
        feedback: feedbackInputSchema.parse({ ...input, ...(ownAnswers ? { ownAnswers } : {}) }),
      }),
    willPlay: (willPlay: "yes" | "maybe" | "no") => submitWillPlay({ ...request, willPlay }),
  };
};

/** A label with a link, whose page asks the questions above. */
async function labelPage(options: Parameters<typeof createListenFixture>[0] = {}) {
  const label = await createListenFixture(options);
  await setRole(label.contactId, "label");
  const saved = await savePageVersion(label.workspaceId, null, LABELS, now, false);
  if (!saved.ok) throw new Error(saved.error);
  const change = async (next: Partial<PageVersionInput>) => {
    const [known] = await listPageVersions(label.workspaceId);
    if (!known) throw new Error("no page version");
    const { id, ...input } = known;
    const result = await savePageVersion(
      label.workspaceId,
      { id, known: input },
      { ...input, ...next },
      now,
      false,
    );
    expect(result).toMatchObject({ ok: true });
  };
  const answers = async () =>
    (await getFeedback(label.workspaceId, label.linkId))?.ownAnswers ?? null;
  return { ...label, ...visitor(label.token), versionId: saved.id, change, answers };
}

async function markSent(...people: { workspaceId: string; recipientId: string }[]) {
  await db()
    .insert(message)
    .values(
      people.map(({ workspaceId, recipientId }) => ({
        workspaceId,
        campaignRecipientId: recipientId,
        state: "sent" as const,
        sentAt: now,
      })),
    );
}

describe("the questions a person gets", () => {
  it("are those of their page version, without its name or role", async () => {
    const label = await labelPage();
    expect(await pageOfListenToken(label.token)).toEqual({
      words: LABELS.words,
      asksWillPlay: false,
      questions: LABELS.questions,
      hides: [],
    });
    expect(await listPageVersions(label.workspaceId)).toEqual([{ id: label.versionId, ...LABELS }]);
  });

  it("are none on a release, and answers to them are refused there", async () => {
    const release = await createReleaseFixture();
    await setRole(release.contactId, "label");
    await savePageVersion(release.workspaceId, null, LABELS, now, false);
    expect(await pageOfListenToken(release.token)).toEqual(normalPage({}));
    expect(await visitor(release.token).press(SIGN, "yes")).toEqual(refused);
  });

  it("go with the plan and come back with it, and the answers stay", async () => {
    const label = await labelPage();
    const { workspaceId, linkId: id } = label;
    await label.press(SIGN, "yes");
    expect(await pageForLink({ workspaceId, id }, now, true)).toEqual(normalPage({}));
    await grantPlan({ workspaceId, plan: "pro", endsAt: null, note: "Tester", grantedBy: null });
    expect((await pageForLink({ workspaceId, id }, now, true)).questions).toEqual(LABELS.questions);
    await revokeGrant(workspaceId);
    expect(await pageForLink({ workspaceId, id }, now, true)).toEqual(normalPage({}));
    expect(await label.answers()).toEqual([own("yes_maybe_no", SIGN, "yes")]);
    expect(await listPageVersions(workspaceId)).toHaveLength(1);
  });

  it("are left out one by one when the database holds something wrong", async () => {
    const label = await labelPage();
    await db()
      .update(pageVersion)
      .set({
        questions: [
          { kind: "yes_maybe_no", text: "<b>Sign?</b>" },
          { kind: "short_text", text: CHANGE },
        ],
      })
      .where(eq(pageVersion.id, label.versionId));
    expect((await pageOfListenToken(label.token)).questions).toEqual([
      { kind: "short_text", text: CHANGE },
    ]);
  });
});

describe("answers", () => {
  it("are saved with the question, and a second one replaces the first", async () => {
    const label = await labelPage();
    expect(await label.press(SIGN, "maybe")).toEqual({ ok: true, created: true });
    expect(await label.press(SIGN, "yes")).toEqual({ ok: true, created: false });
    expect(await label.press(WHEN, "Next year")).toMatchObject({ ok: true });
    expect(
      await label.send({ rating: "4" }, [{ question: CHANGE, answer: "A longer intro" }]),
    ).toMatchObject({ ok: true });
    const all = [
      own("yes_maybe_no", SIGN, "yes"),
      own("choose_one", WHEN, "Next year"),
      own("short_text", CHANGE, "A longer intro"),
    ];
    expect(await label.answers()).toEqual(all);
    // A form without the boxes keeps them; an emptied box clears its answer.
    await label.send({ rating: "5" });
    expect(await label.answers()).toEqual(all);
    await label.send({ rating: "5" }, [{ question: CHANGE, answer: "" }]);
    expect(await label.answers()).toEqual(all.slice(0, 2));
  });

  it("stay as they were given when the question is reworded or deleted with its version", async () => {
    const label = await labelPage();
    await label.press(SIGN, "yes");
    await label.press(WHEN, "This year");
    await label.send({ rating: "4" }, [{ question: CHANGE, answer: "Nothing" }]);
    const given = await label.answers();
    await label.change({
      questions: [
        { kind: "yes_maybe_no", text: "Shall we sign it together?" },
        { kind: "choose_one", text: WHEN, choices: ["In spring", "In autumn"] },
      ],
    });
    expect(await label.answers()).toEqual(given);
    // The new words are a new question, and its answer does not touch the old one.
    await label.press("Shall we sign it together?", "no");
    expect(await label.answers()).toEqual([
      ...(given ?? []),
      own("yes_maybe_no", "Shall we sign it together?", "no"),
    ]);
    await deletePageVersion(label.workspaceId, label.versionId);
    expect(await label.answers()).toHaveLength(4);
  });

  it("to a question the page no longer asks save nothing, and neither does the rest of the form", async () => {
    const label = await labelPage();
    await label.change({ questions: [{ kind: "short_text", text: "Any changes?" }] });
    expect(await label.press(SIGN, "yes")).toEqual(refused);
    expect(await label.send({ rating: "4" }, [{ question: CHANGE, answer: "Louder" }])).toEqual(
      refused,
    );
    expect(await label.answers()).toBeNull();
  });

  it("are only taken for the page's own questions and buttons", async () => {
    const label = await labelPage();
    for (const [question, answer] of [
      ["Can I have your money?", "yes"],
      ["Will you play it?", "yes"],
      [SIGN, "definitely"],
      [WHEN, "Tomorrow"],
      [CHANGE, "Louder"],
    ] as const) {
      expect(await label.press(question, answer), question).toEqual(refused);
    }
    expect(await label.answers()).toBeNull();
  });

  it("are refused for the artist and on a closed link", async () => {
    const label = await labelPage();
    expect(
      await submitOwnAnswer({
        token: label.token,
        sent: { question: SIGN, answer: "yes" },
        signedSessionId: null,
        headers: await memberHeaders(label.workspaceId),
      }),
    ).toEqual({ ok: false, error: "preview" });
    const closed = await labelPage({ state: "revoked" });
    expect(await closed.press(SIGN, "yes")).toEqual({ ok: false, error: "unavailable" });
    expect(await label.answers()).toBeNull();
    expect(await closed.answers()).toBeNull();
  });

  it("stay in their workspace, and the database checks them too", async () => {
    const label = await labelPage();
    const other = await createWorkspace("Other");
    await label.press(SIGN, "yes");
    const [row] = await db()
      .select({ id: feedback.id })
      .from(feedback)
      .where(eq(feedback.listenLinkId, label.linkId));
    if (!row) throw new Error("no feedback");
    expect(await listOwnAnswers(other, [row.id])).toEqual(new Map());
    const insert = (values: Partial<typeof feedbackAnswer.$inferInsert>) =>
      db()
        .insert(feedbackAnswer)
        .values({
          workspaceId: label.workspaceId,
          feedbackId: row.id,
          kind: "yes_maybe_no",
          question: "Another?",
          answer: "yes",
          ...values,
        });
    await expectPgError(insert({ workspaceId: other }), PG_FOREIGN_KEY_VIOLATION);
    await expectPgError(insert({ answer: "surely" }), PG_CHECK_VIOLATION);
    await expectPgError(insert({ question: "" }), PG_CHECK_VIOLATION);
  });

  it("are deleted with the contact, and only theirs", async () => {
    const label = await labelPage();
    const { workspaceId, trackId, campaignId } = label;
    const second = await createListenFixture({ workspaceId, reuse: { trackId, campaignId } });
    await setRole(second.contactId, "label");
    await label.press(SIGN, "yes");
    await label.send({ rating: "4" }, [{ question: CHANGE, answer: "Call me: Sam Example" }]);
    await visitor(second.token).press(SIGN, "no");
    await eraseContact(workspaceId, label.contactId, await createUser());
    expect(
      await db()
        .select({ answer: feedbackAnswer.answer })
        .from(feedbackAnswer)
        .where(eq(feedbackAnswer.workspaceId, workspaceId)),
    ).toEqual([{ answer: "no" }]);
  });

  it("are deleted with the contact also when one is being saved at that moment", async () => {
    const { workspaceId, contactId, linkId } = await labelPage();
    const actor = await createUser();
    const erased = await db().transaction(async (tx) => {
      await tx.select().from(listenLink).where(eq(listenLink.id, linkId)).for("update");
      const [given] = await tx
        .insert(feedback)
        .values({ workspaceId, listenLinkId: linkId })
        .returning({ id: feedback.id });
      const erasing = eraseContact(workspaceId, contactId, actor);
      // Long enough for the deletion to reach the answer that is not saved yet.
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.insert(feedbackAnswer).values({
        workspaceId,
        feedbackId: given?.id ?? "",
        ...own("short_text", CHANGE, "private words"),
      });
      return { erasing };
    });
    await erased.erasing;
    expect(
      await db().select().from(feedbackAnswer).where(eq(feedbackAnswer.workspaceId, workspaceId)),
    ).toEqual([]);
  });
});

describe("“Will you play it?” and its numbers", () => {
  it("never hear of an own answer", async () => {
    const label = await labelPage();
    const { workspaceId, trackId, campaignId, contactId } = label;
    const dj = await createListenFixture({ workspaceId, reuse: { trackId, campaignId } });
    await setRole(dj.contactId, "dj");
    await savePageVersion(workspaceId, null, DJS, now, false);
    await visitor(dj.token).willPlay("yes");
    await markSent(label, dj);

    const before = {
      warmth: (await contactWarmth(workspaceId, [contactId])).get(contactId),
      suggestions: await listWillPlaySuggestions(workspaceId, trackId),
      summary: (await buildTrackReport(workspaceId, trackId))?.summary,
    };
    expect(before.suggestions.map((person) => person.contactId)).toEqual([dj.contactId]);

    await label.press(SIGN, "yes");
    await label.press(WHEN, "This year");
    expect({
      warmth: (await contactWarmth(workspaceId, [contactId])).get(contactId),
      suggestions: await listWillPlaySuggestions(workspaceId, trackId),
      summary: (await buildTrackReport(workspaceId, trackId))?.summary,
    }).toEqual({
      ...before,
      // It is feedback, and nothing else.
      summary: { ...before.summary, feedback: (before.summary?.feedback ?? 0) + 1 },
    });
    const rows = (await getCampaignReport(workspaceId, campaignId))?.messages ?? [];
    expect(rows.find((row) => row.feedbackWillPlay === "yes")?.ownAnswers).toEqual([]);
    expect(rows.find((row) => row.ownAnswers.length > 0)).toMatchObject({
      feedbackWillPlay: null,
      feedbackRating: null,
      ownAnswers: [own("yes_maybe_no", SIGN, "yes"), own("choose_one", WHEN, "This year")],
    });
  });

  it("keep an answer when the page stops asking, also one from a page opened before that", async () => {
    const label = await labelPage();
    const willPlay = async () => (await getFeedback(label.workspaceId, label.linkId))?.willPlay;
    await label.change({ asksWillPlay: true });
    await label.willPlay("yes");
    await label.change({ asksWillPlay: false });
    await label.press(SIGN, "no");
    await label.send({ rating: "3" });
    expect(await willPlay()).toBe("yes");
    expect(await label.willPlay("maybe")).toMatchObject({ ok: true });
    expect(await willPlay()).toBe("maybe");
  });
});

describe("where the artist reads answers", () => {
  it("is the history and the results, never a shared report", async () => {
    const label = await labelPage();
    const { workspaceId, trackId, contactId } = label;
    await label.press(SIGN, "yes");
    await label.send({ rating: "4", publicCredit: "on", creditName: "Harbour Example" }, [
      { question: CHANGE, answer: "The break is too long" },
    ]);
    await markSent(label);
    const entry = (await getContactTimeline(workspaceId, contactId)).find(
      ({ kind }) => kind === "feedback",
    );
    expect(entry).toMatchObject({
      ownAnswers: [
        own("yes_maybe_no", SIGN, "yes"),
        own("short_text", CHANGE, "The break is too long"),
      ],
    });
    const shared = JSON.stringify(await buildTrackReport(workspaceId, trackId));
    expect(shared).toContain("Harbour Example");
    for (const text of [SIGN, CHANGE, "The break is too long"]) {
      expect(shared).not.toContain(text);
    }
  });
});

describe("feedback before a download", () => {
  it("is the stars with any answer, and stays enough when the questions change", async () => {
    const label = await labelPage({ allowDownload: true, feedbackBeforeDownload: true });
    const download = async () =>
      (await loadListeningPage(label.token, browserHeaders()))?.tracks[0].download;
    await label.press(SIGN, "no");
    expect(await download()).toBe("needs_feedback");
    await label.send({ rating: "2" });
    expect(await download()).toBe("ready");
    await label.change({ questions: [] });
    expect(await download()).toBe("ready");
  });
});
