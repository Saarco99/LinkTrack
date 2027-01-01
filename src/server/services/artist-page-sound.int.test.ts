import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { createTranslator } from "use-intl/core";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createUploaded } from "@tests/integration/pool";
import { quietMp3 } from "@tests/support/quiet-mp3";
import { pageResponse } from "@/app/artist-page/respond";
import messages from "@/i18n/messages/en.json";
import { db } from "@/server/db/client";
import {
  artistPage,
  artistPageDay,
  artistPagePart,
  poolClip,
  poolCopy,
  poolEntry,
  poolListen,
  track,
  trackAudio,
  user,
} from "@/server/db/schema";
import type { ArtistPageMode } from "@/server/domain/artist-page/mode";
import { localDateIn } from "@/server/domain/release-day";
import { addToPageDay, claimAddress, readPageNumbers } from "@/server/repositories/artist-pages";
import { addTester, setTesterFeature } from "@/server/repositories/testers";
import { loadPageEditor } from "./artist-page-editor";
import { PAGE_SOUND_BYTES_A_DAY, streamPageSound } from "./artist-page-sound";
import { countPagePlay } from "./artist-page-visits";
import { findArtistPage } from "./artist-pages";
import { moveClip, putInPool, takeOutOfPool } from "./pool";
import { tendPoolClips } from "./pool-clips";

const setting = vi.hoisted(() => ({ pages: "open" as ArtistPageMode, pool: "open" }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), ARTIST_PAGES: setting.pages, POOL_MODE: setting.pool }) };
});
// A page is made in the language of the request; here it is English.
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async (namespace: "artistPage.page") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
beforeEach(async () => {
  setting.pages = "open";
  setting.pool = "open";
  await db().delete(poolEntry);
});
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148 Safari/604.1";

/** A page that plays shorts, and a track of it that is out and in the pool. */
async function createPlayer({ hasFile = true, shortBytes = 0 } = {}) {
  const artist = await createArtist();
  const { workspaceId } = artist;
  const address = `a${randomUUID().slice(0, 12)}`;
  await claimAddress(workspaceId, address, new Date());
  const change = (values: Partial<typeof artistPage.$inferInsert>) =>
    db().update(artistPage).set(values).where(eq(artistPage.workspaceId, workspaceId));
  await change({ isOn: true, wasOn: true });
  await db()
    .insert(artistPagePart)
    .values({ workspaceId, position: 0, kind: "listen", title: "Listen" });
  const trackId = await createUploaded(workspaceId, "Slow Tide", quietMp3(180));
  const changeTrack = (values: Partial<typeof track.$inferInsert>) =>
    db().update(track).set(values).where(eq(track.id, trackId));
  await changeTrack({ status: "released" });
  await db().update(trackAudio).set({ durationMs: 180_000 }).where(eq(trackAudio.trackId, trackId));
  const put = { ...artist, trackId, genres: ["techno" as const], days: 14, clipStart: 60 };
  expect(await putInPool(put)).toEqual({ ok: true });
  if (hasFile) await makeShorts(shortBytes);

  const heard = async () => {
    const page = await findArtistPage(address);
    if (page?.kind !== "page") return [];
    return page.view.parts.flatMap((part) => (part.kind === "listen" ? part.tracks : []));
  };
  return { ...artist, address, trackId, change, changeTrack, heard };
}
const makeShorts = (bytes = 0) =>
  tendPoolClips({
    encoder: {
      async encode({ output, startSeconds, seconds }) {
        await writeFile(output, `part from ${startSeconds} for ${seconds}`.padEnd(bytes));
      },
    },
  });
/** What a visitor gets who asks for a sound. */
const ask = (
  address: string,
  entryId: string,
  version: string,
  other: { range?: string | null; ip?: string } = {},
) => streamPageSound({ address, entryId, version, ip: "203.0.113.9", range: null, ...other });
/** The same with an address as the page has it. */
async function hear(sound: string, other: { range?: string; ip?: string } = {}) {
  const [path, version = ""] = sound.split("?v=");
  const [, page, , entryId = ""] = path!.split("/");
  const response = await ask(page!.slice(1), entryId, version, other);
  return response.ok ? response.text() : response.status;
}
const numbers = (workspaceId: string) =>
  readPageNumbers(workspaceId, localDateIn(new Date(), "UTC"));
const daysOf = (workspaceId: string) =>
  db().select().from(artistPageDay).where(eq(artistPageDay.workspaceId, workspaceId));

describe("the player of an artist page", () => {
  it("plays the short that the artist chose, and nothing else of the track", async () => {
    const { address, heard, trackId, workspaceId } = await createPlayer();
    const [track] = await heard();
    expect(track).toMatchObject({ title: "Slow Tide", seconds: 45 });
    expect(track!.sound).toContain(`/@${address}/sound/${track!.id}?v=`);
    expect(await hear(track!.sound)).toBe("part from 60 for 45");
    expect(await hear(track!.sound, { range: "bytes=0-3" })).toBe("part");

    const [audio] = await db().select().from(trackAudio).where(eq(trackAudio.trackId, trackId));
    for (const version of ["", randomUUID(), `upload-${audio!.id.slice(0, 8)}`]) {
      expect(await hear(`/@${address}/sound/${track!.id}?v=${version}`), version).toBe(404);
    }
    expect(await hear(`/@${address}/sound/not-an-id?v=1`)).toBe(404);

    // Another start: the address of before is over.
    await moveClip(workspaceId, trackId, 90);
    await makeShorts();
    expect(await hear(track!.sound)).toBe(404);
    expect(await hear((await heard())[0]!.sound)).toBe("part from 90 for 45");
  });

  it("goes on for a page that opened before the short had a file of its own", async () => {
    const { heard } = await createPlayer({ hasFile: false });
    const before = (await heard())[0]!.sound;
    expect(before).toContain("?v=cut-60-");
    const sound = await hear(before);
    expect(typeof sound).toBe("string");
    await makeShorts();
    expect((await heard())[0]!.sound).not.toBe(before);
    expect(await hear(before)).toBe(sound);
  });

  it("lets nothing out of a track that is not out, whatever somebody knows of it", async () => {
    const { address, heard, trackId, workspaceId, changeTrack } = await createPlayer();
    await changeTrack({ artworkUrl: "https://covers.example.com/secret.jpg" });
    const entryId = (await heard())[0]!.id;
    const [audio] = await db().select().from(trackAudio).where(eq(trackAudio.trackId, trackId));
    const [clip] = await db().select().from(poolClip).where(eq(poolClip.entryId, entryId));
    const copy = randomUUID();
    await db().insert(poolCopy).values({
      entryId,
      workspaceId,
      audioId: audio!.id,
      version: copy,
      storageKey: clip!.storageKey,
    });
    /** Every version that the pool has of it, short or whole. */
    const upload = audio!.id.slice(0, 8);
    const versions = [clip!.version, `cut-60-${upload}`, `upload-${upload}`, copy];

    const nothingIsThere = async () => {
      const page = await findArtistPage(address);
      const sent = page?.kind === "page" ? await (await pageResponse(page)).text() : "";
      expect(sent).toContain("Nova Lights");
      for (const secret of ["Slow Tide", entryId, trackId, "secret.jpg", workspaceId]) {
        expect(sent).not.toContain(secret);
      }
      for (const version of versions) {
        for (const range of [null, "bytes=0-3"]) {
          const answer = await ask(address, entryId, version, { range });
          expect([answer.status, await answer.text()], version).toEqual([404, ""]);
        }
      }
    };
    for (const values of [
      { status: "unreleased" as const },
      { status: "scheduled" as const, releaseDate: "2020-01-01" },
      // Set to released too early: the day has not come.
      { status: "released" as const, releaseDate: "2999-01-01" },
    ]) {
      await changeTrack(values);
      await nothingIsThere();
    }
    // Out: the short, and still nothing of the whole track.
    await changeTrack({ status: "released", releaseDate: "2020-01-01" });
    expect((await ask(address, entryId, versions[0]!)).status).toBe(200);
    for (const version of versions.slice(2)) {
      expect((await ask(address, entryId, version)).status).toBe(404);
    }
  });

  it("breaks off what is playing when the track is taken back", async () => {
    const { address, heard, changeTrack } = await createPlayer({ shortBytes: 4_000_000 });
    const { id, sound } = (await heard())[0]!;
    const answer = await ask(address, id, sound.split("?v=")[1]!);
    const reader = answer.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    await changeTrack({ status: "scheduled" });
    // Asked again after two seconds.
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    await expect(reader.read()).rejects.toThrow("no longer allowed");
  });

  it("is silent at once when a track is not out, not in the pool, or under another name", async () => {
    const { heard, changeTrack, workspaceId, trackId } = await createPlayer();
    const { sound } = (await heard())[0]!;
    const isSilent = async () => {
      expect(await heard()).toEqual([]);
      expect(await hear(sound)).toBe(404);
    };
    const missing = async () =>
      (await loadPageEditor(workspaceId, new Date()))!.listenTracks.map((one) => one.missing);
    for (const values of [
      { status: "scheduled" as const },
      { status: "released" as const, releaseDate: "2999-01-01" },
    ]) {
      await changeTrack(values);
      await isSilent();
      expect(await missing()).toEqual(["notOut"]);
    }
    await changeTrack({ releaseDate: null, artistDisplay: "Secret Alias" });
    await isSilent();
    expect(await missing()).toEqual(["otherName"]);
    await changeTrack({ artistDisplay: " nova lights " });
    expect(await hear(sound)).toBe("part from 60 for 45");
    await changeTrack({ archivedAt: new Date() });
    await isSilent();
    await changeTrack({ archivedAt: null });
    setting.pool = "off";
    await isSilent();
    setting.pool = "open";
    await takeOutOfPool(workspaceId, trackId);
    await isSilent();
    expect(await missing()).toEqual([]);
  });

  it("is silent while the page or the part is off, and never plays for another page", async () => {
    const { heard, change, workspaceId, userId } = await createPlayer();
    const other = await createPlayer();
    const { sound, id } = (await heard())[0]!;
    await change({ isOn: false });
    expect(await hear(sound)).toBe(404);
    await change({ isOn: true, takenDownAt: new Date(), takenDownReason: "Why" });
    expect(await hear(sound)).toBe(404);
    await change({ takenDownAt: null, takenDownReason: null });
    setting.pages = "testers";
    expect(await hear(sound)).toBe(404);
    const [account] = await db().select().from(user).where(eq(user.id, userId));
    const tester = { email: account!.email, adminUserId: userId };
    await addTester({ ...tester, features: ["pool"] });
    expect(await hear(sound)).toBe(404);
    await addTester({ ...tester, features: ["artistPages"] });
    expect(await hear(sound)).toBe("part from 60 for 45");
    await setTesterFeature({ ...tester, feature: "artistPages", isOn: false });
    expect(await hear(sound)).toBe(404);
    setting.pages = "open";
    expect(await hear(`/@${other.address}/sound/${id}?v=${sound.split("?v=")[1]}`)).toBe(404);
    expect(await hear(sound)).toBe("part from 60 for 45");
    await db()
      .update(artistPagePart)
      .set({ isOn: false })
      .where(eq(artistPagePart.workspaceId, workspaceId));
    expect(await hear(sound)).toBe(404);
  });

  it("adds up what it sends, and stops at the limit of a day", async () => {
    const { heard, workspaceId } = await createPlayer();
    const { sound } = (await heard())[0]!;
    await hear(sound);
    await hear(sound, { range: "bytes=0-3" });
    await expect.poll(() => daysOf(workspaceId)).toMatchObject([{ soundBytes: 19 + 4, plays: 0 }]);
    // The pool's own numbers stay as they are.
    expect(await db().select().from(poolListen)).toEqual([]);
    const { day } = (await daysOf(workspaceId))[0]!;
    await addToPageDay(workspaceId, day, { soundBytes: PAGE_SOUND_BYTES_A_DAY });
    expect(await hear(sound)).toBe(429);
  });

  it("gives one address on the internet only a few answers at once", async () => {
    const { address, heard } = await createPlayer();
    const { id, sound } = (await heard())[0]!;
    const ip = "198.51.100.77";
    const open = await Promise.all(
      Array.from({ length: 13 }, () => ask(address, id, sound.split("?v=")[1]!, { ip })),
    );
    expect(open.map(({ status }) => status).sort()).toEqual([...Array<number>(12).fill(200), 429]);
    expect(await hear(sound)).toBe("part from 60 for 45");
    await Promise.all(open.map((response) => response.body?.cancel()));
    await expect.poll(() => hear(sound, { ip })).toBe("part from 60 for 45");
  });
});

describe("the plays of a page", () => {
  it("count once a day for each visitor and track, and only what the page plays", async () => {
    const { heard, address, workspaceId, changeTrack } = await createPlayer();
    const entryId = (await heard())[0]!.id;
    const play = (other: Partial<Parameters<typeof countPagePlay>[0]> = {}) =>
      countPagePlay({
        address,
        entryId,
        ip: "203.0.113.9",
        userAgent: PHONE,
        ownWorkspaceId: null,
        ...other,
      });
    await play();
    await play();
    await play({ ip: "203.0.113.10" });
    await play({ userAgent: "WhatsApp/2.24" });
    await play({ ownWorkspaceId: workspaceId });
    await play({ entryId: randomUUID() });
    await play({ entryId: "not-an-id" });
    await changeTrack({ status: "unreleased" });
    await play({ ip: "203.0.113.11" });
    expect(await numbers(workspaceId)).toEqual({
      visitors: { today: 0, month: 0 },
      plays: { today: 2, month: 2 },
    });
  });
});
