import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createWorkspace, expectPgError } from "@tests/integration/fixtures";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { GET } from "@/app/artist-background/[pictureId]/route";
import { db } from "@/server/db/client";
import { PG_CHECK_VIOLATION } from "@/server/db/errors";
import { listeningLook, listeningWords } from "@/server/db/schema";
import type { LookInput } from "@/server/domain/listening-look";
import type { StyleInput } from "@/server/domain/listening-style";
import { normalPage } from "@/server/domain/page-versions";
import type { PageWords } from "@/server/domain/page-words";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { getListeningLook } from "@/server/repositories/listening-look";
import { getListeningWords } from "@/server/repositories/listening-words";
import { workspaceUploadBytes } from "@/server/repositories/storage-usage";
import { saveListeningLook, shownLook, removeListeningLook } from "./listening-look";
import { pageOfListenToken } from "./page-words";
import { shownWords } from "./shown-words";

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

const WORDS: PageWords = {
  question: "Gonna spin it?",
  yes: "Spinning it",
  no: "Pass",
  feedbackHeading: "Tell me more",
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

describe("saving the Listening page settings", () => {
  it("saves nothing at all on Basic, not a font, a picture or a word", async () => {
    const workspaceId = await createWorkspace();
    for (const input of [
      { ...plainLook, style: style() },
      { ...plainLook, style: withPicture() },
      { ...plainLook, words: WORDS },
    ]) {
      expect(await saveListeningLook(workspaceId, input, now, true)).toEqual({
        ok: false,
        error: "plan_needed",
      });
    }
    expect(await getListeningLook(workspaceId)).toBeNull();
    expect(await getListeningWords(workspaceId)).toEqual({});
    expect(await filesOf(workspaceId)).toEqual([]);
  });

  it("saves everything together on Pro, and the page shows it", async () => {
    const workspaceId = await createWorkspace();
    await give(workspaceId);
    const input = { ...plainLook, style: withPicture(), words: WORDS };
    expect(await saveListeningLook(workspaceId, input, now, true)).toEqual({ ok: true });
    const look = await shownLook(workspaceId, now, true);
    expect(look?.style.font).toBe("serif");
    expect(look?.style.backdrop).toMatchObject({
      kind: "picture",
      picture: { width: 1600, height: 900 },
    });
    expect(await shownWords(workspaceId, now, true)).toEqual(WORDS);
  });

  it("takes the words off the moment the plan ends, keeps them, and shows them again", async () => {
    const workspaceId = await createWorkspace();
    const endsAt = new Date(now.getTime() + 86_400_000);
    await give(workspaceId, endsAt);
    await saveListeningLook(
      workspaceId,
      { ...plainLook, style: style({ backdrop: "artwork" }), words: WORDS },
      now,
      true,
    );
    expect(await shownLook(workspaceId, endsAt, true)).toBeNull();
    expect(await shownWords(workspaceId, endsAt, true)).toEqual({});
    await revokeGrant(workspaceId);
    expect(await shownWords(workspaceId, now, true)).toEqual({});
    expect(await getListeningWords(workspaceId)).toEqual(WORDS);
    await give(workspaceId);
    expect(await shownWords(workspaceId, now, true)).toEqual(WORDS);
    expect((await shownLook(workspaceId, now, true))?.style).toEqual({
      font: "serif",
      backdrop: { kind: "artwork" },
    });
  });

  it("locks nothing on a server without plans", async () => {
    const workspaceId = await createWorkspace();
    const input = { ...plainLook, style: style(), words: WORDS };
    expect(await saveListeningLook(workspaceId, input, now, false)).toEqual({ ok: true });
    expect(await shownWords(workspaceId, now, false)).toEqual(WORDS);
  });

  it("leaves another workspace's look and words alone", async () => {
    const [mine, other] = [await createWorkspace("A"), await createWorkspace("B")];
    await saveListeningLook(mine, { ...plainLook, style: style(), words: WORDS }, now, false);
    expect(await getListeningWords(other)).toEqual({});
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
  });
});

describe("the words on the page", () => {
  it("replace what was saved, and an empty set brings the page's own words back", async () => {
    const workspaceId = await createWorkspace();
    await saveListeningLook(workspaceId, { ...plainLook, words: WORDS }, now, false);
    await saveListeningLook(workspaceId, { ...plainLook, words: { maybe: "Later" } }, now, false);
    expect(await getListeningWords(workspaceId)).toEqual({ maybe: "Later" });
    // Left out of a save: they stay as they are.
    await saveListeningLook(workspaceId, plainLook, now, false);
    expect(await getListeningWords(workspaceId)).toEqual({ maybe: "Later" });
    await saveListeningLook(workspaceId, { ...plainLook, words: {} }, now, false);
    expect(await getListeningWords(workspaceId)).toEqual({});
  });

  it("stay when the artist goes back to the LinkTrack look", async () => {
    const workspaceId = await createWorkspace();
    await saveListeningLook(workspaceId, { ...plainLook, words: WORDS }, now, false);
    await removeListeningLook(workspaceId);
    expect(await getListeningWords(workspaceId)).toEqual(WORDS);
  });

  it("reach open links only; closed ones keep the page's own words", async () => {
    const open = await createListenFixture({});
    await saveListeningLook(open.workspaceId, { ...plainLook, words: WORDS }, now, false);
    expect(await pageOfListenToken(open.token)).toEqual(normalPage(WORDS));
    for (const state of ["revoked", "expired"] as const) {
      const closed = await createListenFixture({ state });
      await saveListeningLook(closed.workspaceId, { ...plainLook, words: WORDS }, now, false);
      expect(await pageOfListenToken(closed.token)).toEqual(normalPage({}));
    }
    expect(await pageOfListenToken("not-a-token")).toEqual(normalPage({}));
  });

  it("are checked again on the way out: a stored row that breaks the rules counts as none", async () => {
    const workspaceId = await createWorkspace();
    await db()
      .insert(listeningWords)
      .values({ workspaceId, words: { yes: "<script>alert(1)</script>" } });
    expect(await getListeningWords(workspaceId)).toEqual({});
    await expectPgError(
      db()
        .update(listeningWords)
        // Not an object: the database refuses it too.
        .set({ words: ["Yes"] as unknown as PageWords })
        .where(eq(listeningWords.workspaceId, workspaceId)),
      PG_CHECK_VIOLATION,
    );
  });
});
