import "server-only";
import { and, asc, eq, exists, gt, isNull, lt, lte, or, sql } from "drizzle-orm";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { logger } from "@/lib/logger";
import type { NoticePath } from "@/lib/notice-paths";
import { createRunLimit } from "@/lib/run-limit";
import { db } from "@/server/db/client";
import { poolNotification, pushDevice, pushPreference, user } from "@/server/db/schema";
import {
  forNotice,
  NOBODY,
  phoneNewsFor,
  QUIET_MS,
  type PhoneNews,
  type PhoneNotification,
} from "@/server/domain/phone-news";
import { peopleSince, type NewsWindow } from "@/server/repositories/phone-news";
import { poolBlockReason, poolIsThereFor } from "./listeners";
import { deviceIsLive, devicesOf, forgetUnusedDevices } from "./phone-devices";
import { createPhoneSender, type PhoneMessage, type PhoneSender } from "./phone-sender";
import { unreadMessages } from "./pool-chats";
import { noticeStands } from "./pool-out-now";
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
  if (!showNames || !named || kind === "pool") {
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
  switches: Pick<typeof pushPreference.$inferSelect, "plays" | "answers" | "downloads" | "pool">;
}

/** Everybody with a device whose last notifications are some minutes old, the oldest first. */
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
      switches: {
        plays: pushPreference.plays,
        answers: pushPreference.answers,
        downloads: pushPreference.downloads,
        pool: pushPreference.pool,
      },
    })
    .from(pushPreference)
    .innerJoin(user, eq(user.id, pushPreference.userId))
    .where(
      and(
        lt(pushPreference.openedAt, until),
        or(
          isNull(pushPreference.toldUntil),
          lte(pushPreference.toldUntil, new Date(until.getTime() - QUIET_MS)),
        ),
        isNull(user.suspendedAt),
        exists(live),
      ),
    )
    .orderBy(sql`${pushPreference.toldUntil} asc nulls first`, asc(user.id));
}

async function newsFor(person: Listening, { after, until }: NewsWindow): Promise<PhoneNews> {
  const { userId, switches } = person;
  const membership = await getActiveMembership(userId);
  const workspaceId = membership?.workspaceId ?? null;
  const wantsArtists = switches.plays || switches.answers || switches.downloads;
  const people =
    workspaceId !== null && wantsArtists
      ? await peopleSince(workspaceId, { after, until })
      : { plays: NOBODY, answers: NOBODY, downloads: NOBODY };
  const hasPool =
    switches.pool && (await poolIsThereFor(person)) && (await poolBlockReason(userId)) === null;
  if (!hasPool) return { ...people, pool: { messages: 0, notifications: 0 } };
  const [unread, notifications] = await Promise.all([
    unreadMessages({ userId, workspaceId }),
    db().$count(
      poolNotification,
      and(
        eq(poolNotification.userId, userId),
        isNull(poolNotification.readAt),
        noticeStands,
        gt(poolNotification.createdAt, after),
        lte(poolNotification.createdAt, until),
      ),
    ),
  ]);
  const messagesNow = unread.filter((at) => at > after && at <= until).length;
  return { ...people, pool: { messages: messagesNow, notifications } };
}

/** What they hear now. Nothing when all of it was on their screen or in LinkTrack before. */
async function newsNow(person: Listening, until: Date): Promise<PhoneNotification[]> {
  const { openedAt, toldUntil, switches } = person;
  const known = toldUntil !== null && toldUntil > openedAt ? toldUntil : openedAt;
  const fresh = await newsFor(person, { after: known, until });
  if (phoneNewsFor({ total: fresh, fresh }, switches).length === 0) return [];
  const total = known === openedAt ? fresh : await newsFor(person, { after: openedAt, until });
  return phoneNewsFor({ total, fresh }, switches);
}

/**
 * Takes this person's news, in one statement: false when another run did, or
 * they opened LinkTrack meanwhile. So nothing goes out twice.
 */
async function claim({ userId, openedAt, toldUntil }: Listening, until: Date): Promise<boolean> {
  const taken = await db()
    .update(pushPreference)
    .set({ toldUntil: until })
    .where(
      and(
        eq(pushPreference.userId, userId),
        eq(pushPreference.openedAt, openedAt),
        toldUntil === null
          ? isNull(pushPreference.toldUntil)
          : eq(pushPreference.toldUntil, toldUntil),
      ),
    )
    .returning({ userId: pushPreference.userId });
  return taken.length > 0;
}

/** How many devices got something. */
async function tell(person: Listening, until: Date, send: PhoneSender): Promise<number> {
  // Read before the claim: when this fails, the next run has it.
  const news = await newsNow(person, until);
  if (news.length === 0) return 0;
  const devices = await devicesOf(person.userId);
  // Every company of theirs was given up in this run: the next one has their news.
  if (!devices.some((device) => send.reaches(device))) return 0;
  if (!(await claim(person, until))) return 0;
  const outcomes = await Promise.all(
    devices.flatMap((device) => news.map((one) => send(device, wordsOf(one, device)))),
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
