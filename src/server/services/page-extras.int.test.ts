import { randomUUID } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createWorkspace, expectPgError } from "@tests/integration/fixtures";
import {
  browserHeaders,
  createListenFixture,
  memberHeaders,
} from "@tests/integration/listening-fixtures";
import { GET } from "@/app/artist-background/[pictureId]/route";
import { db } from "@/server/db/client";
import { PG_CHECK_VIOLATION } from "@/server/db/errors";
import { feedbackAnswer, listeningExtras, listeningLook, message, user } from "@/server/db/schema";
import type { LookInput } from "@/server/domain/listening-look";
import type { StyleInput } from "@/server/domain/listening-style";
import { answerField, type OwnQuestion } from "@/server/domain/own-questions";
import { EMPTY_EXTRAS, type SavedExtras } from "@/server/domain/page-extras";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { getCampaignReport } from "@/server/repositories/campaign-report";
import { getContactTimeline } from "@/server/repositories/contact-timeline";
import { eraseContact } from "@/server/repositories/contacts";
import { getListeningExtras } from "@/server/repositories/listening-extras";
import { getListeningLook } from "@/server/repositories/listening-look";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import { saveListeningLook, shownLook, removeListeningLook } from "./listening-look";
import { extrasOfListenToken, shownExtras, submitAnswers } from "./page-extras";

// Fictional data only (CLAUDE.md §9).

const now = new Date();
const uploadsDir = process.env.UPLOADS_DIR ?? "";

afterAll(async () => {
  await rm(uploadsDir, { recursive: true, force: true });
});

const u16be = (value: number) => [value >> 8, value & 0xff];
const segment = (marker: number, payload: number[]) => [
  0xff,
  marker,
  ...u16be(payload.length + 2),
  ...payload,
];
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

/** A JPEG's parts with a size in them; the server never decodes the pixels. */
function jpeg(width: number, height: number, extra: number[] = []): Blob {
  return new Blob([
    new Uint8Array([
      0xff,
      0xd8,
      ...extra,
      ...segment(0xdb, [0, ...new Array<number>(64).fill(1)]),
      ...segment(0xc0, [8, ...u16be(height), ...u16be(width), 1, 1, 0x11, 0]),
      ...segment(0xc4, [0, ...new Array<number>(16).fill(0)]),
      ...segment(0xda, [1, 1, 0, 0, 63, 0]),
      0x12,
      0x34,
      0xff,
      0xd9,
    ]),
  ]);
}

const QUESTION: OwnQuestion = { id: randomUUID(), kind: "text", text: "Which radio show?" };
const BUTTONS: OwnQuestion = {
  id: randomUUID(),
  kind: "choice",
  text: "Which mix?",
  choices: ["Club", "Radio"],
};
const EXTRAS: SavedExtras = {
  questions: [QUESTION, BUTTONS],
  moreFromMe: {
    pressKit: "https://example.com/press",
    released: [{ title: "Harbour Lights", url: "https://example.com/harbour" }],
  },
};

const plainLook: LookInput = {
  accent: "#5ad1ff",
  background: "night",
  logoChange: "keep",
  logoTone: "any",
};
const style = (changes: Partial<StyleInput> = {}): StyleInput => ({
  headingFont: "serif",
  backdrop: "plain",
  backdropChange: "keep",
  ...changes,
});
const withPicture = (file: Blob = jpeg(1600, 900)) =>
  style({ backdrop: "picture", backdropChange: "replace", backdropPicture: file });

const give = (workspaceId: string, endsAt: Date | null = null) =>
  grantPlan({ workspaceId, plan: "pro", endsAt, note: "Beta tester", grantedBy: null });

async function filesOf(workspaceId: string): Promise<string[]> {
  try {
    return await readdir(path.join(uploadsDir, workspaceId));
  } catch {
    return [];
  }
}

const answersOf = (listenLinkId: string) =>
  db()
    .select({
      questionId: feedbackAnswer.questionId,
      questionText: feedbackAnswer.questionText,
      answer: feedbackAnswer.answer,
    })
    .from(feedbackAnswer)
    .where(eq(feedbackAnswer.listenLinkId, listenLinkId));

describe("saving on the Look page", () => {
  it("saves nothing at all on Basic, not a font, a question or a link", async () => {
    const workspaceId = await createWorkspace();
    for (const input of [
      { ...plainLook, style: style() },
      { ...plainLook, style: withPicture() },
      { ...plainLook, extras: EXTRAS },
    ]) {
      expect(await saveListeningLook(workspaceId, input, now, true)).toEqual({
        ok: false,
        error: "plan_needed",
      });
    }
    expect(await getListeningLook(workspaceId)).toBeNull();
    expect(await getListeningExtras(workspaceId)).toEqual(EMPTY_EXTRAS);
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("saves everything together on Pro, and the page shows it", async () => {
    const workspaceId = await createWorkspace();
    await give(workspaceId);
    const input = { ...plainLook, style: withPicture(), extras: EXTRAS };
    expect(await saveListeningLook(workspaceId, input, now, true)).toEqual({ ok: true });
    const look = await shownLook(workspaceId, now, true);
    expect(look?.style.font).toBe("serif");
    expect(look?.style.backdrop).toMatchObject({
      kind: "picture",
      picture: { width: 1600, height: 900 },
    });
    expect(await shownExtras(workspaceId, now, true)).toEqual(EXTRAS);
  });

  it("takes the extras off the moment the plan ends, keeps them, and shows them again", async () => {
    const workspaceId = await createWorkspace();
    const endsAt = new Date(now.getTime() + 86_400_000);
    await give(workspaceId, endsAt);
    await saveListeningLook(
      workspaceId,
      { ...plainLook, style: style({ backdrop: "artwork" }), extras: EXTRAS },
      now,
      true,
    );
    expect(await shownLook(workspaceId, endsAt, true)).toBeNull();
    expect(await shownExtras(workspaceId, endsAt, true)).toEqual(EMPTY_EXTRAS);
    await revokeGrant(workspaceId);
    expect(await shownExtras(workspaceId, now, true)).toEqual(EMPTY_EXTRAS);
    expect(await getListeningExtras(workspaceId)).toEqual(EXTRAS);
    await give(workspaceId);
    expect(await shownExtras(workspaceId, now, true)).toEqual(EXTRAS);
    expect((await shownLook(workspaceId, now, true))?.style).toEqual({
      font: "serif",
      backdrop: { kind: "artwork" },
    });
  });

  it("locks nothing on a server without plans", async () => {
    const workspaceId = await createWorkspace();
    const input = { ...plainLook, style: style(), extras: EXTRAS };
    expect(await saveListeningLook(workspaceId, input, now, false)).toEqual({ ok: true });
    expect(await shownExtras(workspaceId, now, false)).toEqual(EXTRAS);
  });

  it("leaves another workspace's look and extras alone", async () => {
    const [mine, other] = [await createWorkspace("A"), await createWorkspace("B")];
    await saveListeningLook(mine, { ...plainLook, style: style(), extras: EXTRAS }, now, false);
    expect(await getListeningExtras(other)).toEqual(EMPTY_EXTRAS);
    expect(await getListeningLook(other)).toBeNull();
  });
});

describe("the background picture", () => {
  it("is kept without metadata, counted, served by a random id, and deleted with the look", async () => {
    const workspaceId = await createWorkspace();
    const gps = segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("GPS 52.37N 4.89E")]);
    expect(
      await saveListeningLook(workspaceId, {
        ...plainLook,
        style: withPicture(jpeg(1600, 900, gps)),
      }),
    ).toEqual({ ok: true });
    const backdrop = (await getListeningLook(workspaceId))?.style.backdrop;
    if (backdrop?.kind !== "picture") throw new Error("no picture");
    const response = await GET(new Request("http://localhost/x"), {
      params: Promise.resolve({ pictureId: backdrop.picture.id }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    const stored = Buffer.from(await response.arrayBuffer());
    expect(stored.toString("latin1")).not.toContain("GPS");
    expect(await workspaceUploadBytes(workspaceId)).toBe(stored.length);

    // Keeping it needs no new file; another background deletes it.
    await saveListeningLook(workspaceId, {
      ...plainLook,
      style: style({ backdrop: "picture", backdropChange: "keep" }),
    });
    expect(await filesOf(workspaceId)).toHaveLength(1);
    await saveListeningLook(workspaceId, { ...plainLook, style: style({ backdrop: "artwork" }) });
    expect(await filesOf(workspaceId)).toEqual([]);
    const gone = await GET(new Request("http://localhost/x"), {
      params: Promise.resolve({ pictureId: backdrop.picture.id }),
    });
    expect(gone.status).toBe(404);

    await saveListeningLook(workspaceId, { ...plainLook, style: withPicture() });
    await removeListeningLook(workspaceId);
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("is refused when it is not a JPEG or WebP of a fitting size, and nothing is saved", async () => {
    const workspaceId = await createWorkspace();
    for (const file of [jpeg(4000, 3000), jpeg(200, 900), new Blob(["<svg/>"])]) {
      expect(
        await saveListeningLook(workspaceId, { ...plainLook, style: withPicture(file) }),
      ).toEqual({ ok: false, error: "backdrop_invalid" });
    }
    expect(
      await saveListeningLook(workspaceId, {
        ...plainLook,
        style: style({ backdrop: "picture", backdropChange: "keep" }),
      }),
    ).toEqual({ ok: false, error: "backdrop_invalid" });
    expect(await getListeningLook(workspaceId)).toBeNull();
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("cannot be stored half, nor without the picture background", async () => {
    const workspaceId = await createWorkspace();
    await expectPgError(
      db()
        .insert(listeningLook)
        .values({ workspaceId, accent: "#5ad1ff", background: "night", backdrop: "picture" }),
      PG_CHECK_VIOLATION,
    );
    await expectPgError(
      db().insert(listeningExtras).values({ workspaceId, pressKitUrl: "javascript:alert(1)" }),
      PG_CHECK_VIOLATION,
    );
  });
});

describe("answers to the artist's own questions", () => {
  async function withQuestions(plansOn = false) {
    const fixture = await createListenFixture({});
    if (plansOn) await give(fixture.workspaceId);
    await saveListeningLook(
      fixture.workspaceId,
      { ...plainLook, extras: EXTRAS },
      now,
      plansOn ? true : false,
    );
    return fixture;
  }
  const send = (token: string, form: Record<string, string>, plansOn = false) =>
    submitAnswers({ token, form, headers: browserHeaders(), plansOn });

  it("are saved with a copy of each question, and editing the question keeps old answers", async () => {
    const { token, linkId, workspaceId } = await withQuestions();
    expect(
      await send(token, {
        [answerField(QUESTION.id)]: " Late Night ",
        [answerField(BUTTONS.id)]: "Club",
      }),
    ).toEqual({ ok: true, created: true });
    expect(await extrasOfListenToken(token)).toMatchObject({
      answers: expect.arrayContaining([{ questionId: BUTTONS.id, answer: "Club" }]),
    });

    const reworded = { ...QUESTION, text: "Which show would play it?" };
    await saveListeningLook(
      workspaceId,
      { ...plainLook, extras: { ...EXTRAS, questions: [reworded, BUTTONS] } },
      now,
      false,
    );
    expect(await answersOf(linkId)).toEqual(
      expect.arrayContaining([
        { questionId: QUESTION.id, questionText: "Which radio show?", answer: "Late Night" },
      ]),
    );
    // Answered again: the new words come with the new answer.
    await send(token, { [answerField(QUESTION.id)]: "Deep Hours" });
    expect(await answersOf(linkId)).toEqual(
      expect.arrayContaining([
        {
          questionId: QUESTION.id,
          questionText: "Which show would play it?",
          answer: "Deep Hours",
        },
        { questionId: BUTTONS.id, questionText: "Which mix?", answer: "Club" },
      ]),
    );
  });

  it("refuse a button the artist did not offer, a long answer and an empty form", async () => {
    const { token, linkId } = await withQuestions();
    for (const form of [
      { [answerField(BUTTONS.id)]: "Dub" },
      { [answerField(QUESTION.id)]: "x".repeat(301) },
      { [answerField(QUESTION.id)]: "  " },
      { "answer-not-a-question": "hi" },
    ]) {
      expect(await send(token, form)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(await answersOf(linkId)).toEqual([]);
  });

  it("are not taken for closed links, from the artist, or once the plan ends", async () => {
    const closed = await createListenFixture({ state: "revoked" });
    expect(await send(closed.token, { [answerField(QUESTION.id)]: "x" })).toEqual({
      ok: false,
      error: "unavailable",
    });

    const { token, workspaceId, linkId } = await withQuestions(true);
    expect(
      await submitAnswers({
        token,
        form: { [answerField(QUESTION.id)]: "x" },
        headers: await memberHeaders(workspaceId),
      }),
    ).toEqual({ ok: false, error: "preview" });
    await revokeGrant(workspaceId);
    expect(await send(token, { [answerField(QUESTION.id)]: "x" }, true)).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(await answersOf(linkId)).toEqual([]);
  });

  it("show in the campaign results and on the contact, and go when the contact is erased", async () => {
    const { token, workspaceId, recipientId, campaignId, contactId, linkId } =
      await withQuestions();
    await db()
      .insert(message)
      .values({ workspaceId, campaignRecipientId: recipientId, state: "sent", sentAt: now });
    await send(token, { [answerField(BUTTONS.id)]: "Radio" });

    const report = await getCampaignReport(workspaceId, campaignId);
    expect(report?.messages[0]?.answers).toMatchObject([
      { questionId: BUTTONS.id, questionText: "Which mix?", answer: "Radio" },
    ]);
    // Answers are not feedback: the usual counts do not change.
    expect(report?.messages[0]?.gaveFeedback).toBe(false);
    expect(await getContactTimeline(workspaceId, contactId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "answered",
          answers: [{ questionText: "Which mix?", answer: "Radio" }],
        }),
      ]),
    );
    // Another workspace sees none of it.
    expect(await getCampaignReport(await createWorkspace(), campaignId)).toBeNull();

    const [owner] = await db()
      .insert(user)
      .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
      .returning({ id: user.id });
    expect(await eraseContact(workspaceId, contactId, owner?.id ?? "")).toBe(true);
    expect(await answersOf(linkId)).toEqual([]);
    const left = await db()
      .select({ id: feedbackAnswer.id })
      .from(feedbackAnswer)
      .where(
        and(eq(feedbackAnswer.workspaceId, workspaceId), eq(feedbackAnswer.listenLinkId, linkId)),
      );
    expect(left).toEqual([]);
  });
});
