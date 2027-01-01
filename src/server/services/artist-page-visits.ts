import "server-only";
import { env } from "@/lib/env";
import { processState } from "@/lib/process-state";
import { addressProblem } from "@/server/domain/artist-page/address";
import { createDayVisitors } from "@/server/domain/artist-page/visitors";
import { classifyUserAgent } from "@/server/domain/listening/user-agent";
import { localDateIn } from "@/server/domain/release-day";
import { startOfLocalDay } from "@/server/domain/send-window";
import { addToPageDay, findPageByAddress } from "@/server/repositories/artist-pages";
import { isHeardOn } from "./artist-pages";

/*
 * How many people came to an artist page and what they heard (ADR-0010,
 * sections 10 and 11): two numbers a day, and nothing about who it was.
 */

const HOUR_MS = 60 * 60 * 1000;

/** Who was here today, and who heard what. */
const remembered = processState("artist-page-visitors", () => {
  const today = { visitors: createDayVisitors(), plays: createDayVisitors() };
  // Also when nobody visits any page any more. It keeps no process running.
  setInterval(() => {
    for (const seen of Object.values(today)) seen.forget(new Date());
  }, HOUR_MS).unref();
  return today;
});

export interface PageVisitor {
  address: string;
  ip: string | null;
  userAgent: string | null;
  /** The workspace of whoever is signed in there. Artists look at their own page often. */
  ownWorkspaceId: string | null;
}

/**
 * Counts somebody once a day. Nothing says whether they were counted, or
 * whether there is a page at all. A page that visitors cannot see counts
 * nobody.
 */
async function countOnce(
  visitor: PageVisitor,
  /** The track that was heard; without one, the page itself. */
  entryId: string | null,
  now: Date,
): Promise<void> {
  const { address, ip, userAgent, ownWorkspaceId } = visitor;
  if (ip === null || classifyUserAgent(userAgent).isBot) return;
  if (addressProblem(address) === "characters") return;
  const page = await findPageByAddress(address, { mode: env().ARTIST_PAGES, now });
  if (!page || page.address !== address) return;
  const { workspaceId, timeZone } = page;
  if (workspaceId === ownWorkspaceId) return;
  if (entryId !== null && !(await isHeardOn(address, entryId, now))) return;
  const day = localDateIn(now, timeZone);
  const visit = { day, dayEnds: startOfLocalDay(day, timeZone, 1), ip, browser: userAgent ?? "" };
  if (entryId === null) {
    if (!remembered.visitors.isNew({ ...visit, page: workspaceId })) return;
    await addToPageDay(workspaceId, day, { visitors: 1 });
  } else {
    if (!remembered.plays.isNew({ ...visit, page: `${workspaceId} ${entryId}` })) return;
    await addToPageDay(workspaceId, day, { plays: 1 });
  }
}

/** Somebody had the page in sight. */
export const countPageVisit = (visitor: PageVisitor, now = new Date()): Promise<void> =>
  countOnce(visitor, null, now);

/** Somebody heard more than 5 seconds of a track on the page. */
export const countPagePlay = (
  visitor: PageVisitor & { entryId: string },
  now = new Date(),
): Promise<void> => countOnce(visitor, visitor.entryId, now);
