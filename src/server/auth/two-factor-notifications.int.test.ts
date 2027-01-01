import { createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { createPushDevice } from "@tests/support/push-device";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { session, user } from "@/server/db/schema";
import { devicesOf, turnOnDevice } from "@/server/services/phone-devices";

// As in idle-sign-out.int.test.ts: an open instance without a mailer, so
// sign-up gives a session at once.
Object.assign(process.env, { ALLOW_SIGNUP: "true" });
for (const name of Object.keys(process.env)) {
  if (name.startsWith("SYSTEM_SMTP_") || name === "SYSTEM_MAIL_FROM") delete process.env[name];
}
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");

vi.setConfig({ testTimeout: 30_000 });

const password = "correct horse battery staple";
const headersOf = (response: { headers: Headers }) =>
  new Headers({
    cookie: response.headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; "),
  });

/** RFC 6238 with the defaults: SHA-1, 30 seconds, 6 digits. */
function codeOf(uri: string): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...(new URL(uri).searchParams.get("secret") ?? "")]
    .map((letter) => letters.indexOf(letter).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

it("notifications stay on when two-step sign-in is turned on and off", async () => {
  const { api } = getAuth();
  const email = `two-step-${randomUUID()}@example.com`;
  const signedUp = await api.signUpEmail({
    body: { name: "Nova Lights", email, password },
    returnHeaders: true,
  });
  const headers = headersOf(signedUp);
  const [owner] = await db().select().from(user).where(eq(user.email, email));
  const sessions = () => db().select().from(session).where(eq(session.userId, owner!.id));
  const [first] = await sessions();
  const endpoint = `https://web.push.apple.com/${randomUUID()}`;
  await turnOnDevice(
    { userId: owner!.id, sessionId: first!.id },
    { endpoint, ...createPushDevice().keys },
  );

  const started = await api.enableTwoFactor({ headers, body: { password } });
  if (!("totpURI" in started)) throw new Error("no code to scan");
  const verified = await api.verifyTOTP({
    headers,
    body: { code: codeOf(started.totpURI) },
    returnHeaders: true,
  });
  const [second, ...others] = await sessions();
  expect(others).toEqual([]);
  expect(second!.id).not.toBe(first!.id);
  expect(await devicesOf(owner!.id)).toMatchObject([{ endpoint, sessionId: second!.id }]);

  await api.disableTwoFactor({ headers: headersOf(verified), body: { password } });
  const [third] = await sessions();
  expect(third!.id).not.toBe(second!.id);
  expect(await devicesOf(owner!.id)).toMatchObject([{ endpoint, sessionId: third!.id }]);

  // Somebody who signs in elsewhere does not take it along.
  await api.signInEmail({ body: { email, password } });
  expect(await devicesOf(owner!.id)).toMatchObject([{ endpoint, sessionId: third!.id }]);
});
