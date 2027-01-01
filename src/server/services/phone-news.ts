import "server-only";
import { and, asc, eq, exists, gt, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { logger } from "@/lib/logger";
import type { NoticePath } from "@/lib/notice-paths";
import { createRunLimit } from "@/lib/run-limit";
import { db } from "@/server/db/client";
import { poolNotification, pushDevice, pushPreference, user } from "@/server/db/schema";
import { bellNewsOf, bellsWithin, pairOf, type BellNews } from "@/server/domain/contact-bell";
import {
  forNotice,
  NOBODY,
  phoneNewsFor,
  QUIET_MS,
  type PhoneNews,
  type PhoneNewsSwitches,
  type PhoneNotification,
} from "@/server/domain/phone-news";
import { bellRows } from "@/server/repositories/contact-bell";
import { peopleSince, type NewsWindow } from "@/server/repositories/phone-news";
import { poolBlockReason, poolIsThereFor } from "./listeners";
import { deviceIsLive, devicesOf, forgetUnusedDevices } from "./phone-devices";
import { createPhoneSender, type PhoneMessage, type PhoneSender } from "./phone-sender";
import { chatsAreThereFor, unreadMessages } from "./pool-chats";
import { noticeStands } from "./pool-out-now";
import { newPrivateTracks } from "./private-pool-tracks";
import { findNotContactable } from "./suppression";
import { getActiveMembership } from "./workspaces";

const log = logger.child({ component: "phone-news" });

/**
 * What is younger waits for the next run. The time of an event is from before
 * it is saved, so one that is being saved now would be left out for good. It
 * also gives an open chat the time to say that the message was read.
 */
const SETTLES_SECONDS = 10;
/** So that one company that is slow to answer holds up few people. */
const PEOPLE_AT_ONCE = 8;
/** After this, nobody new is begun with: a run ends before the next one is due. */
const STARTS_WITHIN_MS = 45_000;

const translate = () =>
  createTranslator({ locale: defaultLocale, messages, namespace: "phoneNews" });

/** Together they stay well under the one length that every message is filled up to (crypto/web-push.ts). */
const LONGEST_NAME = 30;
const LONGEST_TITLE = 60;

/** With names and track titles only for a device whose owner asked for them. */
function wordsOf(news: PhoneNotification, { showNames }: { showNames: boolean }): PhoneMessage {
  const t = translate();
  const { kind, path, text, named, ...numbers } = news;
  const title = t(`${text}.title`, numbers);
  if (!showNames || !named || kind === "pool" || kind === "privatePools") {
    return { kind, path, title, body: t(`${text}.body`) };
  }
  const { name, others, moreTitles } = named;
  return {
    kind,
    path,
    title:
      name === null ? title : t(`${kind}.named`, { name: forNotice(name, LONGEST_NAME), others }),
    body: t("tracks", { title: forNotice(named.title, LONGEST_TITLE), more: moreTitles }),
  };
}

/** One person's first open or first play. Each of them stays on the screen beside the others. */
function wordsOfBell(news: BellNews, { showNames }: { showNames: boolean }): PhoneMessage {
  const t = translate();
  const { what, of, path } = news;
  const name = showNames ? forNotice(news.name, LONGEST_NAME) : t("bell.somebody");
  return {
    kind: `bell:${what}:${pairOf(news)}`,
    path,
    title: t(`bell.${what}`, { name, of }),
    body: showNames ? forNotice(news.title, LONGEST_TITLE) : t("bell.body"),
  };
}

/** "Send a test". It says nothing about anybody: with names on, they are made up. */
export function testMessage(path: NoticePath, { showNames }: { showNames: boolean }): PhoneMessage {
  const t = translate();
  const text = showNames ? "testNamed" : "test";
  return { kind: "test", path, title: t(`${text}.title`), body: t(`${text}.body`) };
}

interface Listening {
  userId: string;
  email: string;
  emailVerified: boolean;
  openedAt: Date;
  toldUntil: Date | null;
  bellUntil: Date | null;
  switches: PhoneNewsSwitches;
}

/** Everybody with a device, and first those whose last notifications are the oldest. */
async function whoListens(until: Date): Promise<Listening[]> {
  const live = db()
    .select({ one: sql`1` })
    .from(pushDevice)
    .where(and(eq(pushDevice.userId, user.id), deviceIsLive));
  return db()
    .select({
      userId: user.id,
      email: user.email,
      emailVerified: user.emailVerified,
      openedAt: pushPreference.openedAt,
      toldUntil: pushPreference.toldUntil,
      bellUntil: pushPreference.bellUntil,
      switches: {
        plays: pushPreference.plays,
        answers: pushPreference.answers,
        downloads: pushPreference.downloads,
        pool: pushPreference.pool,
        privatePools: pushPreference.privatePools,
      },
    })
    .from(pushPreference)
    .innerJoin(user, eq(user.id, pushPreference.userId))
    .where(and(lt(pushPreference.openedAt, until), isNull(user.suspendedAt), exists(live)))
    .orderBy(sql`${pushPreference.toldUntil} asc nulls first`, asc(user.id));
}

/** What came by a bell in this time. Somebody who opted out has none, whatever it says. */
async function bellsOf(workspaceId: string, window: NewsWindow): Promise<BellNews[]> {
  const news = bellNewsOf(await bellRows(workspaceId)).filter(
    ({ at }) => at > window.after && at <= window.until,
  );
  if (news.length === 0) return [];
  const people = [...new Set(news.map(({ person }) => person))];
  const reasons = await findNotContactable(workspaceId, people);
  return news.filter(({ person }) => reasons.get(person) !== "opted_out");
}

/** Whose news this is: their workspace, and what was told there by a bell. */
interface Of {
  workspaceId: string | null;
  toldByBell: ReadonlySet<string>;
}

/** They are about tracks in the track pool, which is not there for everybody with an inbox. */
async function poolNoticesIn(person: Listening, { after, until }: NewsWindow): Promise<number> {
  if (!(await poolIsThereFor(person))) return 0;
  return db().$count(
    poolNotification,
    and(
      eq(poolNotification.userId, person.userId),
      isNull(poolNotification.readAt),
      noticeStands,
      gt(poolNotification.createdAt, after),
      lte(poolNotification.createdAt, until),
    ),
  );
}

async function newsFor(
  person: Listening,
  { workspaceId, toldByBell }: Of,
  { after, until }: NewsWindow,
): Promise<PhoneNews> {
  const { userId, switches } = person;
  const isInTime = (at: Date) => at > after && at <= until;
  const wantsArtists = switches.plays || switches.answers || switches.downloads;
  const people =
    workspaceId !== null && wantsArtists
      ? await peopleSince(workspaceId, { after, until }, toldByBell)
      : { plays: NOBODY, answers: NOBODY, downloads: NOBODY };
  const added = switches.privatePools ? await newPrivateTracks(userId) : [];
  const privatePools = { tracks: added.filter(({ addedAt }) => isInTime(addedAt)).length };
  const hasInbox =
    switches.pool && (await chatsAreThereFor(person)) && (await poolBlockReason(userId)) === null;
  if (!hasInbox) return { ...people, privatePools, pool: { messages: 0, notifications: 0 } };
  const [unread, notifications] = await Promise.all([
    unreadMessages({ userId, workspaceId }),
    poolNoticesIn(person, { after, until }),
  ]);
  return {
    ...people,
    privatePools,
    pool: { messages: unread.filter(isInTime).length, notifications },
  };
}

const later = (one: Date, other: Date | null): Date =>
  other !== null && other > one ? other : one;

/** What is new for everybody together. Nothing when they know all of it. */
async function newsNow(person: Listening, of: Of, until: Date): Promise<PhoneNotification[]> {
  const { openedAt, toldUntil, switches } = person;
  if (toldUntil !== null && until.getTime() - toldUntil.getTime() < QUIET_MS) return [];
  const known = later(openedAt, toldUntil);
  const fresh = await newsFor(person, of, { after: known, until });
  if (phoneNewsFor({ total: fresh, fresh }, switches).length === 0) return [];
  const total = known === openedAt ? fresh : await newsFor(person, of, { after: openedAt, until });
  return phoneNewsFor({ total, fresh }, switches);
}

const isStill = (column: AnyPgColumn, known: Date | null): SQL =>
  known === null ? isNull(column) : eq(column, known);

/**
 * Takes this person's news, in one statement: false when another run did, or
 * they opened LinkTrack meanwhile. So nothing goes out twice.
 */
async function claim(
  { userId, openedAt, toldUntil, bellUntil }: Listening,
  taken: Partial<Pick<typeof pushPreference.$inferInsert, "toldUntil" | "bellUntil">>,
): Promise<boolean> {
  const rows = await db()
    .update(pushPreference)
    .set(taken)
    .where(
      and(
        eq(pushPreference.userId, userId),
        eq(pushPreference.openedAt, openedAt),
        isStill(pushPreference.toldUntil, toldUntil),
        isStill(pushPreference.bellUntil, bellUntil),
      ),
    )
    .returning({ userId: pushPreference.userId });
  return rows.length > 0;
}

/** How many devices got something. */
async function tell(person: Listening, until: Date, send: PhoneSender): Promise<number> {
  const { openedAt, bellUntil } = person;
  const membership = await getActiveMembership(person.userId);
  const workspaceId = membership?.workspaceId ?? null;
  // Read before the claim: when this fails, the next run has it.
  const sinceOpened =
    workspaceId === null ? [] : await bellsOf(workspaceId, { after: openedAt, until });
  const toldByBell = new Set(sinceOpened.filter(({ what }) => what === "played").map(pairOf));
  const bells = bellsWithin(sinceOpened, { after: later(openedAt, bellUntil), until });
  const news = await newsNow(person, { workspaceId, toldByBell }, until);
  if (news.length === 0 && bells.length === 0) return 0;
  const devices = await devicesOf(person.userId);
  // Every company of theirs was given up in this run: the next one has their news.
  if (!devices.some((device) => send.reaches(device))) return 0;
  const taken = {
    ...(news.length > 0 ? { toldUntil: until } : {}),
    ...(bells.length > 0 ? { bellUntil: until } : {}),
  };
  if (!(await claim(person, taken))) return 0;
  const outcomes = await Promise.all(
    devices.flatMap((device) =>
      [
        ...bells.map((one) => wordsOfBell(one, device)),
        ...news.map((one) => wordsOf(one, device)),
      ].map((message) => send(device, message)),
    ),
  );
  return outcomes.filter((outcome) => outcome === "sent").length;
}

export interface PhoneNewsRun {
  people: number;
  sent: number;
}

/**
 * Tells people on their devices what is new since they last opened LinkTrack.
 * After a worker stood still, all of it is one notification of each kind.
 */
export async function sendPhoneNews(
  deps: { send?: PhoneSender; startsWithinMs?: number } = {},
): Promise<PhoneNewsRun> {
  const startsUntil = Date.now() + (deps.startsWithinMs ?? STARTS_WITHIN_MS);
  await forgetUnusedDevices();
  const [time] = (
    await db().execute<{ until: Date | string }>(
      sql`select now() - make_interval(secs => ${SETTLES_SECONDS}) as until`,
    )
  ).rows;
  const until = new Date(time!.until);
  const listening = await whoListens(until);
  const run: PhoneNewsRun = { people: 0, sent: 0 };
  if (listening.length === 0) return run;
  const send = deps.send ?? (await createPhoneSender());
  const limit = createRunLimit(PEOPLE_AT_ONCE);
  const tellOne = async (person: Listening) => {
    if (Date.now() >= startsUntil) return;
    try {
      const sent = await tell(person, until, send);
      run.sent += sent;
      if (sent > 0) run.people += 1;
    } catch (error) {
      // One person's trouble is not the others'. The error of a query names its values.
      log.error("phone news failed for an account", {
        userId: person.userId,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  };
  await Promise.all(listening.map((person) => limit.run(() => tellOne(person))));
  return run;
}
