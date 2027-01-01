import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener } from "@tests/integration/pool";
import { createPushDevice } from "@tests/support/push-device";
import { db } from "@/server/db/client";
import { pushDevice, pushKey, pushPreference, session, user } from "@/server/db/schema";
import { leavePool, listenerData } from "./listeners";
import {
  browserVisited,
  devicesOf,
  endBrowser,
  forgetDevice,
  forgetUnusedDevices,
  moveDevice,
  placeOfDevice,
  publicPushKey,
  pushSigningKeys,
  readNotificationSettings,
  setNewsSwitch,
  setShowNames,
  turnOffAllDevices,
  turnOffDevice,
  turnOnDevice,
} from "./phone-devices";

beforeEach(async () => {
  await db().delete(pushKey);
});

const browser = () => ({
  endpoint: `https://web.push.apple.com/${randomUUID()}`,
  ...createPushDevice().keys,
});
async function signIn(userId: string) {
  const [row] = await db()
    .insert(session)
    .values({ userId, token: randomUUID(), expiresAt: sql`now() + interval '1 day'` })
    .returning({ id: session.id });
  return { userId, sessionId: row!.id };
}
const runOut = (sessionId: string) =>
  db()
    .update(session)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(session.id, sessionId));
const seenDaysAgo = (endpoint: string, days: number) =>
  db()
    .update(pushDevice)
    .set({ seenAt: sql`now() - make_interval(days => ${days})` })
    .where(eq(pushDevice.endpoint, endpoint));
const openedDaysAgo = (userId: string, days: number) =>
  db()
    .update(pushPreference)
    .set({ openedAt: sql`now() - make_interval(days => ${days})` })
    .where(eq(pushPreference.userId, userId));
const hasOpenedNow = async (userId: string) => {
  const [row] = await db().select().from(pushPreference).where(eq(pushPreference.userId, userId));
  return row!.openedAt.getTime() > Date.now() - 60_000;
};
const rowsOf = (userId: string) =>
  db().select().from(pushDevice).where(eq(pushDevice.userId, userId));

describe("the key", () => {
  it("is made once, also by several processes at the same moment, and stored encrypted", async () => {
    const keys = await Promise.all(Array.from({ length: 6 }, () => publicPushKey()));
    expect(new Set(keys).size).toBe(1);
    const [row, ...more] = await db().select().from(pushKey);
    expect(more).toEqual([]);
    expect(row!.publicKey).toBe(keys[0]);
    const pair = await pushSigningKeys();
    expect(pair.publicKey).toBe(keys[0]);
    expect(row!.privateKeyEncrypted).toMatch(/^v1\./);
    expect(row!.privateKeyEncrypted).not.toContain(pair.privateKey);
  });
});

describe("a device", () => {
  it("is on for the sign-in it was turned on in", async () => {
    const { userId } = await createArtist();
    const [phone, computer] = [await signIn(userId), await signIn(userId)];
    expect(await readNotificationSettings(phone)).toEqual({
      isOn: false,
      others: 0,
      showNames: false,
      switches: { plays: true, answers: true, downloads: true, pool: true, privatePools: true },
    });
    expect(await turnOnDevice(phone, browser())).toBe(true);
    expect(await readNotificationSettings(phone)).toMatchObject({ isOn: true, others: 0 });
    expect(await readNotificationSettings(computer)).toMatchObject({ isOn: false, others: 1 });
    expect(await turnOnDevice(computer, browser())).toBe(true);
    await turnOffDevice(phone.sessionId);
    expect(await readNotificationSettings(phone)).toMatchObject({ isOn: false, others: 1 });
    await turnOffAllDevices(userId);
    expect(await rowsOf(userId)).toEqual([]);
  });

  it("is there once, also with a new address or a new person", async () => {
    const [first, second] = [await createArtist(), await createArtist()];
    const one = await signIn(first.userId);
    const [old, current] = [browser(), browser()];
    await turnOnDevice(one, old);
    await turnOnDevice(one, current);
    await turnOnDevice(one, current);
    expect((await rowsOf(first.userId)).map(({ endpoint }) => endpoint)).toEqual([
      current.endpoint,
    ]);
    const other = await signIn(second.userId);
    await turnOnDevice(other, current);
    expect(await rowsOf(first.userId)).toEqual([]);
    expect(await devicesOf(second.userId)).toMatchObject([{ endpoint: current.endpoint }]);
  });

  it("is refused at another address, or with keys that are none", async () => {
    const { userId } = await createArtist();
    const phone = await signIn(userId);
    const good = browser();
    for (const wrong of [
      { ...good, endpoint: "https://example.com/hook" },
      { ...good, endpoint: "http://169.254.169.254/latest" },
      { ...good, p256dh: "AAAA" },
      { ...good, auth: "" },
    ]) {
      expect(await turnOnDevice(phone, wrong)).toBe(false);
    }
    expect(await rowsOf(userId)).toEqual([]);
  });

  it("can stand in on this machine only in a build made for the tests", () => {
    const endpoint = "http://127.0.0.1:3804/push/abc";
    expect(placeOfDevice(endpoint)?.service).toBe("test");
    vi.stubEnv("LINKTRACK_TEST_BUILD", "");
    expect(placeOfDevice(endpoint)).toBeNull();
    vi.unstubAllEnvs();
  });

  it("keeps its address out of errors", async () => {
    const { userId } = await createArtist();
    const good = browser();
    const gone = { userId, sessionId: randomUUID() };
    const error = await turnOnDevice(gone, good).catch((reason: unknown) => reason);
    expect(String(error)).toContain("turning on notifications failed (23503)");
    expect((error as Error).cause).toBeUndefined();
    expect(String((error as Error).stack)).not.toContain(good.endpoint);
  });

  // Which ways end a sign-in: auth/device-endings.int.test.ts.
  it("goes on when the sign-in ran out, and stops with a suspension", async () => {
    const [idle, suspended] = [await createArtist(), await createArtist()];
    for (const { userId } of [idle, suspended]) {
      const phone = await signIn(userId);
      await turnOnDevice(phone, browser());
      await runOut(phone.sessionId);
    }
    await db()
      .update(user)
      .set({ suspendedAt: sql`now()` })
      .where(eq(user.id, suspended.userId));
    expect(await devicesOf(idle.userId)).toHaveLength(1);
    expect(await devicesOf(suspended.userId)).toEqual([]);
  });

  it("is forgotten after 90 days in which nobody was signed in there", async () => {
    const { userId } = await createArtist();
    const [forgotten, used] = [browser(), browser()];
    await turnOnDevice(await signIn(userId), forgotten);
    await turnOnDevice(await signIn(userId), used);
    await seenDaysAgo(forgotten.endpoint, 91);
    await seenDaysAgo(used.endpoint, 89);
    expect(await devicesOf(userId)).toMatchObject([{ endpoint: used.endpoint }]);
    await forgetUnusedDevices();
    expect(await rowsOf(userId)).toMatchObject([{ endpoint: used.endpoint }]);
  });

  it("goes on when two-step sign-in replaces the session, for the same person only", async () => {
    const [own, other] = [await createArtist(), await createArtist()];
    const [before, after] = [await signIn(own.userId), await signIn(own.userId)];
    await turnOnDevice(before, browser());
    const move = { fromSessionId: before.sessionId, toSessionId: after.sessionId };
    await moveDevice({ userId: other.userId, ...move });
    expect(await readNotificationSettings(before)).toMatchObject({ isOn: true });
    await moveDevice({ userId: own.userId, ...move });
    await db().delete(session).where(eq(session.id, before.sessionId));
    expect(await readNotificationSettings(after)).toMatchObject({ isOn: true, others: 0 });
  });
});

describe("somebody opens LinkTrack in a browser with notifications", () => {
  const isFresh = async (endpoint: string) => {
    const [row] = await db().select().from(pushDevice).where(eq(pushDevice.endpoint, endpoint));
    return row!.seenAt.getTime() > Date.now() - 60_000;
  };

  it("counts for the 90 days and the number, and only when they are signed in", async () => {
    const { userId } = await createArtist();
    const [phone, device] = [await signIn(userId), browser()];
    await turnOnDevice(phone, device);
    await seenDaysAgo(device.endpoint, 80);
    await openedDaysAgo(userId, 80);
    // Somebody who found the phone presses a notification now and then.
    expect(await browserVisited(device.endpoint, null)).toBe("kept");
    expect(await isFresh(device.endpoint)).toBe(false);
    expect(await hasOpenedNow(userId)).toBe(false);
    expect(await browserVisited(device.endpoint, phone)).toBe("kept");
    expect(await isFresh(device.endpoint)).toBe(true);
    expect(await hasOpenedNow(userId)).toBe(true);
  });

  it("gets a new address in place of the old one, also when it asks twice", async () => {
    const { userId } = await createArtist();
    const [phone, before, after] = [await signIn(userId), browser(), browser()];
    await turnOnDevice(phone, before);
    const [device] = await rowsOf(userId);
    // Not for somebody who only has the address.
    expect(await browserVisited(before.endpoint, null, after)).toBe("kept");
    expect(await rowsOf(userId)).toMatchObject([before]);
    for (let time = 0; time < 2; time += 1) {
      expect(await browserVisited(before.endpoint, phone, after)).toBe("kept");
      expect(await rowsOf(userId)).toMatchObject([{ ...after, id: device!.id }]);
    }
    const elsewhere = { ...browser(), endpoint: "https://example.com/hook" };
    expect(await browserVisited(after.endpoint, phone, elsewhere)).toBe("ended");
    expect(await rowsOf(userId)).toEqual([]);
  });

  it("belongs to the new sign-in of the same person, and ends with that one", async () => {
    const { userId } = await createArtist();
    const [before, device] = [await signIn(userId), browser()];
    await turnOnDevice(before, device);
    await runOut(before.sessionId);
    const after = await signIn(userId);
    expect(await browserVisited(device.endpoint, after)).toBe("signedInAgain");
    expect(await readNotificationSettings(after)).toMatchObject({ isOn: true, others: 0 });
    await db().delete(session).where(eq(session.id, after.sessionId));
    expect(await rowsOf(userId)).toEqual([]);
  });

  it("ends them when it is somebody else, who did not turn them on", async () => {
    const [first, second] = [await createArtist(), await createArtist()];
    const device = browser();
    await turnOnDevice(await signIn(first.userId), device);
    expect(await browserVisited(device.endpoint, await signIn(second.userId))).toBe("ended");
    expect(await rowsOf(first.userId)).toEqual([]);
    expect(await rowsOf(second.userId)).toEqual([]);
    // The browser hears that its address is of no use, and gives it back.
    expect(await browserVisited(device.endpoint, null)).toBe("ended");
  });

  it("ends by its address alone when somebody signs out there", async () => {
    const { userId } = await createArtist();
    const [phone, device] = [await signIn(userId), browser()];
    await turnOnDevice(phone, device);
    await turnOnDevice(await signIn(userId), browser());
    await runOut(phone.sessionId);
    await endBrowser(device.endpoint);
    expect(await rowsOf(userId)).toHaveLength(1);
  });
});

describe("the sign-in of a device", () => {
  const isThere = async (sessionId: string) =>
    (await db().$count(session, eq(session.id, sessionId))) > 0;

  // It has an IP address and the name of a browser.
  it.each<[string, (device: ReturnType<typeof browser>, userId: string) => Promise<unknown>]>([
    ["is turned off everywhere", (_, userId) => turnOffAllDevices(userId)],
    ["signs out", ({ endpoint }) => endBrowser(endpoint)],
    [
      "is gone",
      async ({ endpoint }, userId) => {
        const row = (await rowsOf(userId)).find((device) => device.endpoint === endpoint);
        await forgetDevice(row!.id);
      },
    ],
    [
      "is forgotten",
      async ({ endpoint }) => {
        await seenDaysAgo(endpoint, 91);
        await forgetUnusedDevices();
      },
    ],
    [
      "hangs on a new sign-in",
      async ({ endpoint }, userId) => browserVisited(endpoint, await signIn(userId)),
    ],
    ["is turned on again", async (device, userId) => turnOnDevice(await signIn(userId), device)],
    [
      "has another person",
      async ({ endpoint }) => browserVisited(endpoint, await signIn((await createArtist()).userId)),
    ],
  ])("is deleted when it had run out and the device %s", async (_, end) => {
    const { userId } = await createArtist();
    const [ranOut, stillOn] = [await signIn(userId), await signIn(userId)];
    const [first, second] = [browser(), browser()];
    await turnOnDevice(ranOut, first);
    await turnOnDevice(stillOn, second);
    await runOut(ranOut.sessionId);
    await end(first, userId);
    expect(await isThere(ranOut.sessionId)).toBe(false);
    // Nobody is signed out by it.
    await endBrowser(second.endpoint);
    expect(await isThere(stillOn.sessionId)).toBe(true);
  });
});

describe("when the time starts", () => {
  it("is now for each device that is turned on, and for a kind that is switched", async () => {
    const { userId } = await createArtist();
    await setNewsSwitch(userId, "plays", false);
    await openedDaysAgo(userId, 3);
    await turnOnDevice(await signIn(userId), browser());
    expect(await hasOpenedNow(userId)).toBe(true);
    await openedDaysAgo(userId, 3);
    await setNewsSwitch(userId, "plays", true);
    expect(await hasOpenedNow(userId)).toBe(true);
  });
});

describe("the switches and the data", () => {
  it("are one for all devices, and in the download without an address", async () => {
    const userId = await createListener();
    const phone = await signIn(userId);
    const device = browser();
    await turnOnDevice(phone, device);
    await setNewsSwitch(userId, "pool", false);
    await setNewsSwitch(userId, "plays", false);
    await setNewsSwitch(userId, "plays", true);
    expect((await readNotificationSettings(phone)).switches).toEqual({
      plays: true,
      answers: true,
      downloads: true,
      pool: false,
      privatePools: true,
    });
    const data = await listenerData(userId);
    expect(data!.phoneNotifications).toEqual({
      devices: [
        {
          through: "apple",
          turnedOnAt: expect.any(Date),
          lastSentAt: null,
          lastSeenAt: expect.any(Date),
          showsNamesAndTitles: false,
        },
      ],
      tellsAbout: { plays: true, answers: true, downloads: true, pool: false, privatePools: true },
      lastOpenedAt: expect.any(Date),
      toldUntil: null,
      toldOfContactsWithBellUntil: null,
    });
    const file = JSON.stringify(data);
    for (const secret of Object.values(device)) expect(file).not.toContain(secret);
  });

  it("has names and titles for one device, until it is turned on again", async () => {
    const { userId } = await createArtist();
    const [phone, studio] = [await signIn(userId), await signIn(userId)];
    expect(await setShowNames(studio, true)).toBe(false);
    const address = browser();
    await turnOnDevice(phone, browser());
    await turnOnDevice(studio, address);
    expect(await setShowNames(studio, true)).toBe(true);
    expect(await readNotificationSettings(studio)).toMatchObject({ isOn: true, showNames: true });
    expect(await readNotificationSettings(phone)).toMatchObject({ isOn: true, showNames: false });
    // The same person, in the same browser: the choice stays.
    const again = await signIn(userId);
    expect(await browserVisited(address.endpoint, again)).toBe("signedInAgain");
    expect(await readNotificationSettings(again)).toMatchObject({ isOn: true, showNames: true });
    await turnOffDevice(again.sessionId);
    await turnOnDevice(again, address);
    expect(await readNotificationSettings(again)).toMatchObject({ isOn: true, showNames: false });
  });

  it("go with the account", async () => {
    const userId = await createListener();
    await turnOnDevice(await signIn(userId), browser());
    const left = await leavePool({ userId, signedInAt: new Date() });
    expect(left).toEqual({ ok: true, accountDeleted: true });
    expect(await rowsOf(userId)).toEqual([]);
    expect(await db().$count(pushPreference, eq(pushPreference.userId, userId))).toBe(0);
  });
});
