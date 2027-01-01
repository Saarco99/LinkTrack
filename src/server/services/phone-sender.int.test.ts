import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createArtist } from "@tests/integration/pool";
import { startFakePush, type FakePush } from "@tests/support/fake-push";
import { db } from "@/server/db/client";
import { pushDevice, session } from "@/server/db/schema";
import { devicesOf, publicPushKey, turnOnDevice } from "./phone-devices";
import { createPhoneSender, type PhoneMessage } from "./phone-sender";

// The suite logs errors only. This keeps every line, to look for what must not be there.
const lines = vi.hoisted((): string[] => []);
vi.mock("@/lib/logger", async (original) => {
  const actual = await original<typeof import("@/lib/logger")>();
  const write = (line: string) => void lines.push(line);
  return { ...actual, logger: actual.createLogger({ level: "debug", write }) };
});

let service: FakePush;
beforeAll(async () => {
  service = await startFakePush();
});
afterAll(() => service.close());

const message: PhoneMessage = {
  kind: "plays",
  title: "2 people played your music",
  body: "",
  path: "/dashboard",
};

async function phone() {
  const { userId } = await createArtist();
  const [row] = await db()
    .insert(session)
    .values({ userId, token: randomUUID(), expiresAt: sql`now() + interval '1 day'` })
    .returning({ id: session.id });
  const browser = service.newDevice();
  await turnOnDevice({ userId, sessionId: row!.id }, browser.subscription);
  const [device] = await devicesOf(userId);
  return { userId, browser, device: device! };
}
const stored = async (id: string) =>
  (await db().select().from(pushDevice).where(eq(pushDevice.id, id)))[0];

it("sends what only the device can read, with the headers the services ask for", async () => {
  const { browser, device } = await phone();
  const send = await createPhoneSender();
  await expect(send(device, message)).resolves.toBe("sent");
  await expect(send(device, { ...message, kind: "pool" })).resolves.toBe("sent");
  expect(browser.messages()[0]).toEqual(message);
  const [first, second] = service.requests.filter(({ path }) => path === browser.path);
  expect(first!.headers).toMatchObject({
    "content-encoding": "aes128gcm",
    "content-length": String(first!.body.length),
    ttl: "86400",
    authorization: expect.stringMatching(
      new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${await publicPushKey()}$`),
    ),
  });
  expect(first!.headers.topic).toHaveLength(32);
  expect(second!.headers.topic).not.toBe(first!.headers.topic);
  expect(first!.body.toString("latin1")).not.toContain("played");
  expect((await stored(device.id))!.lastSentAt).toBeInstanceOf(Date);
});

it("deletes a device that is gone, and keeps one after another trouble", async () => {
  const send = await createPhoneSender();
  for (const status of [404, 410]) {
    const { browser, device } = await phone();
    service.answer(browser.path, status);
    await expect(send(device, message)).resolves.toBe("gone");
    expect(await stored(device.id)).toBeUndefined();
  }
  for (const status of [400, 403, 429, 503]) {
    const { browser, device } = await phone();
    service.answer(browser.path, status);
    await expect(send(device, message)).resolves.toBe("failed");
    expect((await stored(device.id))!.lastSentAt).toBeNull();
  }
});

it("stops asking a company that does not answer, for this run, and goes on with the others", async () => {
  const send = await createPhoneSender({ timeoutMs: 200 });
  const [{ device }, other] = [await phone(), await phone()];
  const asked: string[] = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = new URL(input as URL);
    asked.push(url.hostname);
    if (url.hostname !== "localhost") return real(input, init);
    return new Promise((_, reject) => {
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason as Error));
    });
  });
  const silent = { ...device, endpoint: device.endpoint.replace("127.0.0.1", "localhost") };
  expect(send.reaches(silent)).toBe(true);
  const waiting = Array.from({ length: 20 }, () => send(silent, message));
  // 20 are in line for the other company, and this one does not wait for them.
  await expect(send(other.device, message)).resolves.toBe("sent");
  expect(asked.filter((host) => host === "localhost")).toHaveLength(8);
  expect(new Set(await Promise.all(waiting))).toEqual(new Set(["failed"]));
  expect(asked.filter((host) => host === "localhost").length).toBeLessThan(12);
  expect([send.reaches(silent), send.reaches(other.device)]).toEqual([false, true]);
  vi.restoreAllMocks();
});

it("follows no redirect", async () => {
  const { browser, device } = await phone();
  service.answer(browser.path, 307, `${service.origin}/elsewhere`);
  await expect((await createPhoneSender())(device, message)).resolves.toBe("failed");
  expect(service.requests.map(({ path }) => path)).not.toContain("/elsewhere");
});

it("asks no address that is not allowed, also when it is stored", async () => {
  const { browser, device } = await phone();
  const asked = vi.spyOn(globalThis, "fetch");
  vi.stubEnv("LINKTRACK_TEST_BUILD", "");
  await expect((await createPhoneSender())(device, message)).resolves.toBe("gone");
  vi.unstubAllEnvs();
  expect(asked).not.toHaveBeenCalled();
  expect(browser.messages()).toEqual([]);
  expect(await stored(device.id)).toBeUndefined();
});

it("logs which service and why, and never an address, a key, a name or a title", async () => {
  const named = { ...message, title: "Mara Example played your music", body: "Night Drive" };
  const send = await createPhoneSender();
  const { device } = await phone();
  const endpoint = "http://127.0.0.1:1/push/secret-address";
  lines.length = 0;
  await expect(send({ ...device, endpoint }, named)).resolves.toBe("failed");
  const refused = await phone();
  service.answer(refused.browser.path, 503);
  await send(refused.device, named);
  const written = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(written).toMatchObject([
    { msg: "a notification could not be sent", service: "test" },
    { msg: "a notification was refused", service: "test", status: 503 },
  ]);
  expect(written[0]!.error).toEqual(expect.any(String));
  const secrets = ["secret-address", refused.browser.path, device.auth, device.p256dh];
  for (const secret of [...secrets, "Mara", "played", "Night Drive"])
    expect(lines.join("")).not.toContain(secret);
});
