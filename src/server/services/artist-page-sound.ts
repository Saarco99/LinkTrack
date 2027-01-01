import "server-only";
import { env } from "@/lib/env";
import { localDateIn } from "@/server/domain/release-day";
import {
  addToPageDay,
  findPageByAddress,
  readPageSoundBytes,
} from "@/server/repositories/artist-pages";
import { isHeardOn } from "./artist-pages";
import { counted, unavailableResponse } from "./listening-media";
import { openAnswers } from "./open-answers";
import { openEntry, tooMany } from "./pool";
import { shortOf } from "./pool-sound";

/*
 * The sound of an artist page (ADR-0010, section 11): the shorts of the tracks
 * that are on it at this moment, and never a whole track.
 */

/**
 * The most one page sends in a day on the artist's clock, because the traffic
 * costs money: about 2,800 shorts at 320 kbit/s, and more than 7,000 at 128.
 */
export const PAGE_SOUND_BYTES_A_DAY = 5 * 1024 ** 3;

/** One address on the internet can be a few people, and a browser opens a second one while it jumps. */
const takePlace = openAnswers("artist-page-open-answers", 12);

/** One short, for anybody who can see the page. Everything else gets the same answer. */
export async function streamPageSound(input: {
  address: string;
  entryId: string;
  /** Which file of it, as the page says. */
  version: string;
  ip: string | null;
  range: string | null;
  /** The visitor's request, which ends when they leave. */
  signal?: AbortSignal;
}): Promise<Response> {
  const { address, entryId, version, range } = input;
  // Before anything is waited for, or many requests at once would all find a place.
  const leave = takePlace(input.ip ?? "");
  if (!leave) return tooMany();
  let isRunning = false;
  try {
    const now = new Date();
    const mode = env().ARTIST_PAGES;
    if (!(await isHeardOn(address, entryId))) return unavailableResponse();
    const [page, entry] = await Promise.all([
      findPageByAddress(address, { mode, now }),
      openEntry(entryId),
    ]);
    const send = entry && shortOf(entry, version);
    if (!page || !send) return unavailableResponse();
    const { workspaceId } = page;
    const day = localDateIn(now, page.timeZone);
    if ((await readPageSoundBytes(workspaceId, day)) >= PAGE_SOUND_BYTES_A_DAY) return tooMany();
    const response = await send(range);
    if (!response) return unavailableResponse();
    if (!response.ok || !response.body) return response;
    isRunning = true;
    return counted(workspaceId, response, {
      signal: input.signal,
      onEnd: async (bytes) => {
        try {
          if (bytes > 0) await addToPageDay(workspaceId, day, { soundBytes: bytes });
        } finally {
          leave();
        }
      },
      mayGoOn: () => isHeardOn(address, entryId),
    });
  } finally {
    if (!isRunning) leave();
  }
}
