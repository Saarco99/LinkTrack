import { createHmac, randomBytes } from "node:crypto";

/*
 * Who was on an artist page today (ADR-0010, section 10), in memory and
 * nowhere else. A visitor is a code of their address on the internet and their
 * browser, made with a random key that each page has for one day. When the day
 * is over, key and codes are gone, and no number leads back to anybody.
 */

export interface PageVisit {
  /** The workspace of the page. */
  page: string;
  /** The day on the artist's clock, and when it ends. */
  day: string;
  dayEnds: Date;
  ip: string;
  /** What the browser calls itself. */
  browser: string;
}

/** Past a limit nobody new is counted that day, so that made-up browsers fill nothing. */
export const VISITOR_LIMITS = {
  /** One address can be a whole club, and phones of one kind count as one anyway. */
  browsersAnAddress: 50,
  browsersAPage: 20_000,
  browsersInAll: 200_000,
} as const;

interface PageDay {
  day: string;
  ends: number;
  key: Buffer;
  /** The codes of browsers, by the code of their address. */
  seen: Map<string, Set<string>>;
  size: number;
}

export interface DayVisitors {
  /** Whether this visitor was not on the page today. They are remembered then. */
  isNew(visit: PageVisit): boolean;
  /** Drops the days that are over. */
  forget(now: Date): void;
  /** How many browsers are remembered. */
  size(): number;
}

export function createDayVisitors(
  limits: Readonly<Record<keyof typeof VISITOR_LIMITS, number>> = VISITOR_LIMITS,
): DayVisitors {
  const pages = new Map<string, PageDay>();
  let inAll = 0;
  const drop = (page: string) => {
    inAll -= pages.get(page)?.size ?? 0;
    pages.delete(page);
  };

  return {
    isNew({ page, day, dayEnds, ip, browser }) {
      let today = pages.get(page);
      if (today && today.day !== day) {
        drop(page);
        today = undefined;
      }
      if (inAll >= limits.browsersInAll) return false;
      if (!today) {
        today = { day, ends: dayEnds.getTime(), key: randomBytes(32), seen: new Map(), size: 0 };
        pages.set(page, today);
      }
      if (today.size >= limits.browsersAPage) return false;
      const { key, seen } = today;
      const code = (text: string) =>
        createHmac("sha256", key).update(text).digest("base64url").slice(0, 16);
      const address = code(ip);
      const browsers = seen.get(address) ?? new Set<string>();
      const visitor = code(`${ip}\n${browser}`);
      if (browsers.has(visitor) || browsers.size >= limits.browsersAnAddress) return false;
      seen.set(address, browsers.add(visitor));
      today.size += 1;
      inAll += 1;
      return true;
    },
    forget(now) {
      for (const [page, { ends }] of pages) if (ends <= now.getTime()) drop(page);
    },
    size: () => inAll,
  };
}
