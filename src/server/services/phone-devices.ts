import "server-only";
import { and, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { env } from "@/lib/env";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import {
  areDeviceKeys,
  createSigningKeys,
  type DeviceKeys,
  type SigningKeys,
} from "@/server/crypto/web-push";
import { db, type Database } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/errors";
import { pushDevice, pushKey, pushPreference, session, user } from "@/server/db/schema";
import type { PhoneNewsKind, PhoneNewsSwitches } from "@/server/domain/phone-news";
import { pushPlaceOf, type BrowserAddress, type PushPlace } from "@/server/domain/push-service";
import { isTestBuild } from "@/server/licence/keys";

/*
 * The browsers that show LinkTrack's notifications, what somebody wants to be
 * told on them, and the key that LinkTrack signs with (ADR-0009).
 *
 * The address of a device and its keys are a secret of that person. A failed
 * query names its values, so what writes them goes through `quietly`.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Where a device is, or null when it is not with a browser's own service. The
 * browser tests have a stand-in on this machine. That takes a build made for
 * them, on this machine; no setting of a server allows it (licence/keys.ts).
 */
export function placeOfDevice(endpoint: string): PushPlace | null {
  const testService = isTestBuild() && LOCAL_HOSTS.has(new URL(env().APP_URL).hostname);
  return pushPlaceOf(endpoint, { testService });
}

async function quietly<Result>(what: string, work: Promise<Result>): Promise<Result> {
  return work.catch((error: unknown) => {
    throw new Error(`${what} failed (${pgErrorCode(error) ?? "unknown"})`);
  });
}

async function storedKey() {
  const [row] = await db().select().from(pushKey);
  return row ?? null;
}

/** Made on first use. Of two processes at once, both end with the same pair. */
async function ensureKey() {
  const stored = await storedKey();
  if (stored) return stored;
  const { publicKey, privateKey } = createSigningKeys();
  await db()
    .insert(pushKey)
    .values({ publicKey, privateKeyEncrypted: encrypt("push-key", privateKey) })
    .onConflictDoNothing();
  const saved = await storedKey();
  if (!saved) throw new Error("push key is missing after insert");
  return saved;
}

/** What a browser needs to know who may send to it. */
export const publicPushKey = async (): Promise<string> => (await ensureKey()).publicKey;

export async function pushSigningKeys(): Promise<SigningKeys> {
  const { publicKey, privateKeyEncrypted } = await ensureKey();
  return { publicKey, privateKey: decrypt("push-key", privateKeyEncrypted) };
}

/** A browser in which this person was not signed in for so long is forgotten. */
const FORGOTTEN_AFTER = sql`now() - interval '90 days'`;

/**
 * Also when its sign-in ran out: a notification has only numbers in it, or the
 * names that somebody asked for on that device after reading who may see them. A
 * sign-in that somebody ended has no device any more (db/schema/push.ts).
 * In a query that joins `user`.
 */
export const deviceIsLive = and(isNull(user.suspendedAt), gt(pushDevice.seenAt, FORGOTTEN_AFTER));

export interface Device extends DeviceKeys {
  id: string;
  sessionId: string;
  endpoint: string;
  /** Its notifications may have names and track titles. */
  showNames: boolean;
}

export const devicesOf = async (userId: string): Promise<Device[]> =>
  db()
    .select({
      id: pushDevice.id,
      sessionId: pushDevice.sessionId,
      endpoint: pushDevice.endpoint,
      p256dh: pushDevice.p256dh,
      auth: pushDevice.auth,
      showNames: pushDevice.showNames,
    })
    .from(pushDevice)
    .innerJoin(user, eq(user.id, pushDevice.userId))
    .where(and(eq(pushDevice.userId, userId), deviceIsLive));

/** Whether a notification would reach them anywhere. */
export const hasNotifications = async (userId: string): Promise<boolean> =>
  (await devicesOf(userId)).length > 0;

type Writer = Pick<Database, "delete" | "insert">;

/**
 * A sign-in that ran out stays while a device hangs on it (auth/auth.ts), with
 * the IP address and the name of the browser. When the device goes, or hangs on
 * another sign-in, nothing needs it any more.
 */
async function deleteRunOutSessions(tx: Writer, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.delete(session).where(and(inArray(session.id, ids), lt(session.expiresAt, sql`now()`)));
}

/** Every device that goes, but not with its sign-in, goes through here. */
async function deleteDevices(tx: Writer, which: SQL | undefined): Promise<void> {
  const gone = await tx.delete(pushDevice).where(which).returning({ id: pushDevice.sessionId });
  await deleteRunOutSessions(
    tx,
    gone.map(({ id }) => id),
  );
}
const endDevices = (which: SQL): Promise<void> =>
  db().transaction((tx) => deleteDevices(tx, which));

/** What came before this moment they can see in LinkTrack, on any of their devices. */
async function hasOpened(tx: Writer, userId: string): Promise<void> {
  const times = { openedAt: sql`now()` };
  await tx
    .insert(pushPreference)
    .values({ userId, ...times })
    .onConflictDoUpdate({ target: pushPreference.userId, set: times });
}

const areFromBrowser = ({ endpoint, p256dh, auth }: BrowserAddress): boolean =>
  placeOfDevice(endpoint) !== null && areDeviceKeys({ p256dh, auth });

/**
 * Turns notifications on for the browser of this sign-in, which has one
 * address. False when the address or the keys are not a browser's. They tell
 * of what comes from now on: whoever turns them on has LinkTrack open.
 */
export async function turnOnDevice(
  who: { userId: string; sessionId: string },
  device: BrowserAddress,
): Promise<boolean> {
  if (!areFromBrowser(device)) return false;
  const { endpoint, p256dh, auth } = device;
  // Names are a choice for this time only: who turns them on again is asked again.
  const values = { ...who, endpoint, p256dh, auth, showNames: false };
  await quietly(
    "turning on notifications",
    db().transaction(async (tx) => {
      // The address it had before. And when somebody else signed in to this
      // browser before, from now on it is this person's.
      await deleteDevices(
        tx,
        or(eq(pushDevice.sessionId, who.sessionId), eq(pushDevice.endpoint, endpoint)),
      );
      // Two presses at once end as one.
      await tx
        .insert(pushDevice)
        .values(values)
        .onConflictDoUpdate({ target: pushDevice.endpoint, set: values });
      await hasOpened(tx, who.userId);
    }),
  );
  return true;
}

export const turnOffDevice = (sessionId: string): Promise<void> =>
  endDevices(eq(pushDevice.sessionId, sessionId));

export const turnOffAllDevices = (userId: string): Promise<void> =>
  endDevices(eq(pushDevice.userId, userId));

/** The service said that this one is gone. */
export const forgetDevice = (id: string): Promise<void> => endDevices(eq(pushDevice.id, id));

/**
 * Turning two-step sign-in on or off gives this browser a new sign-in and ends
 * the old one. Nobody signed out, so its notifications go on.
 */
export async function moveDevice(input: {
  userId: string;
  fromSessionId: string;
  toSessionId: string;
}): Promise<void> {
  await db()
    .update(pushDevice)
    .set({ sessionId: input.toSessionId })
    .where(and(eq(pushDevice.sessionId, input.fromSessionId), eq(pushDevice.userId, input.userId)));
}

/** Whether a device hangs on this sign-in, which then stays when it runs out (auth/auth.ts). */
export const hasDevice = async (sessionId: string): Promise<boolean> =>
  (await db().$count(pushDevice, eq(pushDevice.sessionId, sessionId))) > 0;

export type BrowserVisit =
  /** The browser goes on as it is. */
  | "kept"
  /** After its sign-in ran out, the same person signed in again. */
  | "signedInAgain"
  /** Not the address of anybody, or not any more: the browser gives it back. */
  | "ended";

/**
 * LinkTrack is open in a browser that has notifications on. Whoever has the
 * address is that browser. Only somebody signed in counts as there, or a press
 * now and then would keep a lost phone for ever. When another person signed in
 * there, the earlier one's notifications end: they are not for whoever uses it
 * now.
 *
 * `renewed` takes the place of the address, which ends by itself at some
 * companies. The browser asks again when it did not hear the answer, so both
 * are looked up.
 */
export async function browserVisited(
  endpoint: string,
  who: { userId: string; sessionId: string } | null,
  renewed?: BrowserAddress,
): Promise<BrowserVisit> {
  const known = [endpoint, ...(renewed ? [renewed.endpoint] : [])];
  return quietly(
    "looking up a browser",
    db().transaction(async (tx) => {
      const [device] = await tx
        .select({
          id: pushDevice.id,
          userId: pushDevice.userId,
          sessionId: pushDevice.sessionId,
        })
        .from(pushDevice)
        .where(inArray(pushDevice.endpoint, known))
        .for("update");
      if (!device) return "ended";
      if (who === null) return "kept";
      const isOther = who.userId !== device.userId;
      if (isOther || (renewed && !areFromBrowser(renewed))) {
        await deleteDevices(tx, eq(pushDevice.id, device.id));
        return "ended";
      }
      if (renewed) {
        await deleteDevices(
          tx,
          and(eq(pushDevice.endpoint, renewed.endpoint), ne(pushDevice.id, device.id)),
        );
      }
      const { sessionId, userId } = who;
      const address = renewed && {
        endpoint: renewed.endpoint,
        p256dh: renewed.p256dh,
        auth: renewed.auth,
      };
      await tx
        .update(pushDevice)
        .set({ seenAt: sql`now()`, sessionId, ...address })
        .where(eq(pushDevice.id, device.id));
      await hasOpened(tx, userId);
      if (sessionId === device.sessionId) return "kept";
      await deleteRunOutSessions(tx, [device.sessionId]);
      return "signedInAgain";
    }),
  );
}

/** Somebody pressed "Sign out" in this browser. The sign-in may have run out long before. */
export const endBrowser = (endpoint: string): Promise<void> =>
  quietly("ending notifications", endDevices(eq(pushDevice.endpoint, endpoint)));

export const forgetUnusedDevices = (): Promise<void> =>
  endDevices(lt(pushDevice.seenAt, FORGOTTEN_AFTER));

const ALL_ON: PhoneNewsSwitches = {
  plays: true,
  answers: true,
  downloads: true,
  pool: true,
  privatePools: true,
};

export interface NotificationSettings {
  /** The browser of this sign-in has them on. */
  isOn: boolean;
  /** How many other browsers of this person do. */
  others: number;
  /** The browser of this sign-in shows names and track titles. */
  showNames: boolean;
  switches: PhoneNewsSwitches;
}

export async function readNotificationSettings(who: {
  userId: string;
  sessionId: string;
}): Promise<NotificationSettings> {
  const [devices, [switches]] = await Promise.all([
    devicesOf(who.userId),
    db()
      .select({
        plays: pushPreference.plays,
        answers: pushPreference.answers,
        downloads: pushPreference.downloads,
        pool: pushPreference.pool,
        privatePools: pushPreference.privatePools,
      })
      .from(pushPreference)
      .where(eq(pushPreference.userId, who.userId)),
  ]);
  const here = devices.find(({ sessionId }) => sessionId === who.sessionId);
  return {
    isOn: here !== undefined,
    others: devices.filter((device) => device !== here).length,
    showNames: here?.showNames ?? false,
    switches: switches ?? ALL_ON,
  };
}

/** Names and track titles, for the browser of this sign-in only. False when it has none on. */
export async function setShowNames(
  who: { userId: string; sessionId: string },
  on: boolean,
): Promise<boolean> {
  const changed = await db()
    .update(pushDevice)
    .set({ showNames: on })
    .where(and(eq(pushDevice.sessionId, who.sessionId), eq(pushDevice.userId, who.userId)))
    .returning({ id: pushDevice.id });
  return changed.length > 0;
}

/**
 * One of the switches, for all devices of this person. They have LinkTrack
 * open, so a kind that they switch on again tells of what comes from now on.
 */
export async function setNewsSwitch(
  userId: string,
  kind: PhoneNewsKind,
  on: boolean,
): Promise<void> {
  const changed = { [kind]: on, openedAt: sql`now()` };
  await db()
    .insert(pushPreference)
    .values({ userId, ...changed })
    .onConflictDoUpdate({ target: pushPreference.userId, set: changed });
}

/** For "Download my data": the devices by their company, and never their address. */
export async function notificationData(userId: string) {
  const [devices, [preference]] = await Promise.all([
    db()
      .select({
        endpoint: pushDevice.endpoint,
        turnedOnAt: pushDevice.createdAt,
        lastSentAt: pushDevice.lastSentAt,
        lastSeenAt: pushDevice.seenAt,
        showsNamesAndTitles: pushDevice.showNames,
      })
      .from(pushDevice)
      .where(eq(pushDevice.userId, userId))
      .orderBy(pushDevice.createdAt),
    db().select().from(pushPreference).where(eq(pushPreference.userId, userId)),
  ]);
  const { plays, answers, downloads, pool, privatePools } = preference ?? ALL_ON;
  return {
    devices: devices.map(({ endpoint, ...device }) => ({
      through: placeOfDevice(endpoint)?.service ?? null,
      ...device,
    })),
    tellsAbout: { plays, answers, downloads, pool, privatePools },
    lastOpenedAt: preference?.openedAt ?? null,
    toldUntil: preference?.toldUntil ?? null,
    toldOfContactsWithBellUntil: preference?.bellUntil ?? null,
  };
}
