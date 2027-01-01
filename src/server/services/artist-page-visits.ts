import "server-only";
import { env } from "@/lib/env";
import { processState } from "@/lib/process-state";
import { addressProblem } from "@/server/domain/artist-page/address";
import { createDayVisitors } from "@/server/domain/artist-page/visitors";
import { classifyUserAgent } from "@/server/domain/listening/user-agent";
import { localDateIn } from "@/server/domain/release-day";
import { startOfLocalDay } from "@/server/domain/send-window";
import { addPageVisitor, findPageByAddress } from "@/server/repositories/artist-pages";

/*
 * How many people came to an artist page (ADR-0010, section 10): one number a
 * day, and nothing about who it was.
 */

const HOUR_MS = 60 * 60 * 1000;

const visitors = processState("artist-page-visitors", () => {
  const today = createDayVisitors();
  // Also when nobody visits any page any more. It keeps no process running.
  setInterval(() => today.forget(new Date()), HOUR_MS).unref();
  return today;
});

/**
 * Counts somebody who looked at a page, once a day. Nothing says whether they
 * were counted, or whether there is a page at all. A page that visitors cannot
 * see counts nobody.
 */
export async function countPageVisit(
  visit: {
    address: string;
    ip: string | null;
    userAgent: string | null;
    /** The workspace of whoever is signed in there. Artists look at their own page often. */
    ownWorkspaceId: string | null;
  },
  now = new Date(),
): Promise<void> {
  const { address, ip, userAgent, ownWorkspaceId } = visit;
  if (ip === null || classifyUserAgent(userAgent).isBot) return;
  if (addressProblem(address) === "characters") return;
  const page = await findPageByAddress(address, { mode: env().ARTIST_PAGES, now });
  if (!page || page.address !== address) return;
  const { workspaceId, timeZone } = page;
  if (workspaceId === ownWorkspaceId) return;
  const day = localDateIn(now, timeZone);
  const dayEnds = startOfLocalDay(day, timeZone, 1);
  if (!visitors.isNew({ page: workspaceId, day, dayEnds, ip, browser: userAgent ?? "" })) return;
  await addPageVisitor(workspaceId, day);
}
