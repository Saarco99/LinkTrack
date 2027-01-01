import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { quietMp3 } from "../../support/quiet-mp3";
import { E2E_UPLOADS_DIR } from "../config";
import { queryMail } from "./mail-database";
import { storeStreamCopy } from "./stream-copy";

/** The track on the screen, by its title. Not by its role: a window over the feed hides it from a screen reader. */
export const inFeed = (page: Page, title: string): Locator =>
  page.locator('[role="feed"] > article:not([inert])').filter({ hasText: title });

/** The newest first: the same order in every test. "For you" is another one each day. */
export const NEWEST = "/pool?order=new";

/** Opens a page of the feed, and waits until it takes presses and keys. */
export async function openFeed(page: Page, address = NEWEST): Promise<void> {
  await page.goto(address);
  await expect(page.getByRole("feed")).toBeFocused();
}

interface Watched {
  players: HTMLAudioElement[];
  /** Every time that two tracks sounded at once. */
  clashes: string[];
}

/**
 * The players of the feed are not in the page, so this keeps them for the
 * test, and notes whenever two different tracks sound at once. Call it before
 * the page opens.
 */
export async function watchSound(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const players: HTMLAudioElement[] = [];
    const clashes: string[] = [];
    Object.assign(window, { watchedSound: { players, clashes } satisfies Watched });
    const look = () => {
      const tracks = new Set(
        players
          // The first press also plays a moment of silence, to open the second player.
          .filter((audio) => !audio.paused && !audio.src.startsWith("data:"))
          .map((audio) => /tracks\/([^/]+)\//.exec(audio.src)?.[1] ?? audio.src),
      );
      if (tracks.size > 1) clashes.push([...tracks].join(" and "));
    };
    window.Audio = new Proxy(window.Audio, {
      construct(target, given) {
        const audio = Reflect.construct(target, given) as HTMLAudioElement;
        players.push(audio);
        for (const event of ["play", "playing", "timeupdate"]) audio.addEventListener(event, look);
        return audio;
      },
    });
    setInterval(look, 20);
  });
}

const watched = <T>(page: Page, ask: (sound: Watched) => T): Promise<T> =>
  page.evaluate(`(${ask.toString()})(window.watchedSound)`);

export interface Sounding {
  entryId: string;
  /** The short, and not the whole track. */
  clip: boolean;
  /** Seconds in that file. */
  at: number;
}

/** What the page plays now, or null while it is silent. */
export async function soundOf(page: Page): Promise<Sounding | null> {
  const playing = await watched(page, ({ players }) =>
    players
      // One that could not load is not paused, and still makes no sound.
      .filter((audio) => !audio.paused && audio.error === null && !audio.src.startsWith("data:"))
      .map((audio) => ({ src: audio.src, at: audio.currentTime })),
  );
  const [first] = playing;
  if (!first) return null;
  const url = new URL(first.src);
  return {
    entryId: url.pathname.split("/")[3] ?? "",
    clip: url.searchParams.has("clip"),
    at: first.at,
  };
}

/** This track is heard, and goes on. */
export async function expectSound(page: Page, entryId: string): Promise<void> {
  await expect.poll(async () => (await soundOf(page))?.entryId ?? "silence").toBe(entryId);
  const before = (await soundOf(page))?.at ?? 0;
  await expect
    .poll(async () => Math.abs(((await soundOf(page))?.at ?? before) - before))
    .not.toBe(0);
}

export async function expectSilence(page: Page): Promise<void> {
  await expect.poll(() => soundOf(page)).toBeNull();
}

/** Since the page opened, no two tracks sounded at once. */
export async function expectOneAtATime(page: Page): Promise<void> {
  expect(await watched(page, ({ clashes }) => clashes)).toEqual([]);
}

/** A finger that moves up (or down, with a number below 0) over the track. Needs a page with touch. */
export async function swipe(page: Page, share = 0.6): Promise<void> {
  const { width, height } = page.viewportSize()!;
  const client = await page.context().newCDPSession(page);
  const x = Math.round(width / 3);
  const middle = height * 0.45;
  const at = (part: number) => [{ x, y: Math.round(middle + height * share * (0.5 - part)) }];
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let step = 1; step <= 8; step += 1) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step / 8) });
    await page.waitForTimeout(12);
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
}

/** A waveform with a quiet start, two breaks and louder parts between them. */
export const madeUpPeaks = (): number[] =>
  Array.from({ length: 2000 }, (_, index) => {
    const place = index / 2000;
    const part =
      place < 0.08 ? 0.3 : place > 0.42 && place < 0.52 ? 0.35 : place > 0.92 ? 0.25 : 0.8;
    return (
      Math.round((part + 0.12 * Math.sin(index / 7) + 0.08 * Math.sin(index / 2.3)) * 1000) / 1000
    );
  });

export interface PoolTrackOptions {
  title: string;
  version?: string;
  artist?: string;
  bpm?: number;
  musicalKey?: string;
  genres?: string[];
  /** The newest comes first. */
  hoursAgo?: number;
  daysLeft?: number;
  /** How long the track is, and where its short starts. */
  seconds?: number;
  clipStart?: number;
  /** With a file for the short, as the worker makes it. */
  clipFile?: boolean;
  /** Only for a page that answers for the pictures itself: no test asks another host. */
  artwork?: boolean;
}

/** A track of an artist with a file that can be heard, as an upload and the worker leave it. */
export async function storeTrack(
  workspaceId: string,
  options: Pick<
    PoolTrackOptions,
    "title" | "version" | "artist" | "bpm" | "musicalKey" | "artwork" | "seconds"
  >,
): Promise<{ trackId: string; audioId: string }> {
  const { title, seconds = 60 } = options;
  const [track] = await queryMail<{ id: string }>(
    `insert into track (workspace_id, title, version, artist_display, bpm, musical_key, artwork_url)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [
      workspaceId,
      title,
      options.version ?? null,
      options.artist ?? null,
      options.bpm ?? null,
      options.musicalKey ?? null,
      options.artwork ? "https://example.com/cover.jpg" : null,
    ],
  );
  const trackId = track!.id;
  const [audio] = await queryMail<{ id: string }>(
    `insert into track_audio
       (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, duration_ms, peaks)
     values ($1, $2, $3, 'master.wav', 'audio/wav', 100, $4, $5) returning id`,
    [
      workspaceId,
      trackId,
      `${workspaceId}/${randomUUID()}.wav`,
      seconds * 1000,
      JSON.stringify(madeUpPeaks()),
    ],
  );
  await storeStreamCopy(workspaceId, trackId, quietMp3(seconds), queryMail);
  return { trackId, audioId: audio!.id };
}

/** Puts a track in the pool as an artist and the worker do; track-pool.spec.ts does it with the form. */
export async function putInFeed(
  workspaceId: string,
  options: PoolTrackOptions,
): Promise<{ entryId: string; trackId: string }> {
  const { title, clipStart = 0, clipFile = false, genres = ["techno"] } = options;
  const { trackId, audioId } = await storeTrack(workspaceId, options);
  const [entry] = await queryMail<{ id: string }>(
    `insert into pool_entry
       (workspace_id, track_id, title, genres, clip_start_seconds, starts_at, ends_at)
     values ($1, $2, $3, $4, $5, now() - make_interval(hours => $6), now() + make_interval(days => $7))
     returning id`,
    [workspaceId, trackId, title, genres, clipStart, options.hoursAgo ?? 1, options.daysLeft ?? 7],
  );
  const entryId = entry!.id;
  if (clipFile) {
    const key = `${workspaceId}/${randomUUID()}.mp3`;
    await mkdir(path.join(E2E_UPLOADS_DIR, workspaceId), { recursive: true });
    await writeFile(path.join(E2E_UPLOADS_DIR, key), quietMp3(45));
    await queryMail(
      `insert into pool_clip (entry_id, workspace_id, audio_id, start_seconds, storage_key)
       values ($1, $2, $3, $4, $5)`,
      [entryId, workspaceId, audioId, clipStart, key],
    );
  }
  return { entryId, trackId };
}

/** The full track's own lighter copy, as the worker makes it. */
export async function storePoolCopy(
  entryId: string,
  { seconds, hoursAgo = 0 }: { seconds: number; hoursAgo?: number },
): Promise<void> {
  const [entry] = await queryMail<{ workspace_id: string }>(
    "select workspace_id from pool_entry where id = $1",
    [entryId],
  );
  const key = `${entry!.workspace_id}/${randomUUID()}.mp3`;
  await writeFile(path.join(E2E_UPLOADS_DIR, key), quietMp3(seconds));
  await queryMail(
    `insert into pool_copy (entry_id, workspace_id, audio_id, storage_key, created_at)
     select entry.id, entry.workspace_id, audio.id, $2, now() - make_interval(hours => $3)
     from pool_entry entry join track_audio audio on audio.track_id = entry.track_id
     where entry.id = $1`,
    [entryId, key, hoursAgo],
  );
}

/** Where the full track is while the pool has no copy of it. */
export async function fullTrackAddress(entryId: string): Promise<string> {
  const [audio] = await queryMail<{ id: string }>(
    `select audio.id from pool_entry entry join track_audio audio on audio.track_id = entry.track_id
     where entry.id = $1`,
    [entryId],
  );
  return `/pool/tracks/${entryId}/audio?full=upload-${audio!.id.slice(0, 8)}`;
}

/** People who heard a track, by what they do. The first of them also did the rest. */
export async function addListeners(
  entryId: string,
  roles: Record<string, number>,
  { likes = 0, wouldPlay = 0, wentOn = 0, heardMost = 0 } = {},
): Promise<void> {
  const people = Object.entries(roles).flatMap(([role, count]) =>
    Array.from({ length: count }, () => ({ id: randomUUID(), role })),
  );
  const crowd = JSON.stringify(
    people.map((one, n) => ({
      ...one,
      liked: n < likes,
      would_play: n < wouldPlay,
      went_on: n < wentOn,
      depth: n < heardMost ? 75 : 25,
    })),
  );
  const row = `jsonb_to_recordset($1::jsonb) as one
    (id uuid, role listener_role, liked boolean, would_play boolean, went_on boolean, depth int)`;
  await queryMail(
    `insert into "user" (id, name, email, email_verified)
     select id, 'Jo Example', 'jo-' || id || '@example.com', true from ${row}`,
    [crowd],
  );
  await queryMail(
    `insert into listener_profile (user_id, public_name, role) select id, 'Jo', role from ${row}`,
    [crowd],
  );
  await queryMail(
    `insert into pool_listen (entry_id, workspace_id, user_id, day, listened_ms, played, depth, went_on)
     select entry.id, entry.workspace_id, one.id, current_date, 30000, true, one.depth, one.went_on
     from pool_entry entry, ${row} where entry.id = $2`,
    [crowd, entryId],
  );
  await queryMail(
    `insert into pool_reaction (entry_id, workspace_id, user_id, liked_at, would_play_at)
     select entry.id, entry.workspace_id, one.id,
       case when one.liked then now() end, case when one.would_play then now() end
     from pool_entry entry, ${row} where entry.id = $2 and (one.liked or one.would_play)`,
    [crowd, entryId],
  );
}
