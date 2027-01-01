import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPushDevice } from "@tests/support/push-device";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { pushDevice, rateLimit, session, user, verification } from "@/server/db/schema";
import { suspendUser, signOutEverywhere } from "@/server/services/admin-users";
import { resetPassword } from "@/server/services/password-reset";
import { turnOnDevice } from "@/server/services/phone-devices";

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
const ORIGIN = "http://localhost:3000";

const headersOf = (response: { headers: Headers }) =>
  new Headers({
    origin: ORIGIN,
    cookie: response.headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; "),
  });

let person: { userId: string; email: string };
let phone: Headers;
let computer: Headers;

/** Signs in, and turns notifications on in that browser. */
async function signedInDevice(response: { headers: Headers; response: { token: string | null } }) {
  const [row] = await db()
    .select()
    .from(session)
    .where(eq(session.token, response.response.token ?? ""));
  const endpoint = `https://web.push.apple.com/${randomUUID()}`;
  await turnOnDevice(
    { userId: row!.userId, sessionId: row!.id },
    { endpoint, ...createPushDevice().keys },
  );
  return { headers: headersOf(response), token: row!.token, sessionId: row!.id };
}

let phoneToken: string;
let phoneSession: string;
let computerSession: string;
beforeEach(async () => {
  await db().delete(rateLimit);
  const email = `endings-${randomUUID()}@example.com`;
  const first = await signedInDevice(
    await getAuth().api.signUpEmail({
      body: { name: "Nova Lights", email, password },
      returnHeaders: true,
    }),
  );
  const second = await signedInDevice(
    await getAuth().api.signInEmail({ body: { email, password }, returnHeaders: true }),
  );
  const [row] = await db().select().from(user).where(eq(user.email, email));
  person = { userId: row!.id, email };
  phone = first.headers;
  phoneToken = first.token;
  phoneSession = first.sessionId;
  computer = second.headers;
  computerSession = second.sessionId;
});

const runOut = (sessionId: string) =>
  db()
    .update(session)
    .set({ expiresAt: sql`now() - interval '1 hour'` })
    .where(eq(session.id, sessionId));
const devices = async () =>
  (await db().select().from(pushDevice).where(eq(pushDevice.userId, person.userId))).map(
    ({ sessionId }) => sessionId,
  );

/** As the browser would, through the address of the endpoint. */
const post = (path: string, headers: Headers, body: object = {}) =>
  getAuth().handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      method: "POST",
      headers: new Headers([...headers, ["content-type", "application/json"]]),
      body: JSON.stringify(body),
    }),
  );

describe("a sign-in that ran out by itself", () => {
  it("keeps the notifications, also after Better Auth tidied up", async () => {
    await runOut(phoneSession);
    expect(await getAuth().api.getSession({ headers: phone })).toBeNull();
    expect(
      await (
        await getAuth().handler(new Request(`${ORIGIN}/api/auth/get-session`, { headers: phone }))
      ).json(),
    ).toBeNull();
    expect((await devices()).sort()).toEqual([phoneSession, computerSession].sort());
    // It is no way back in.
    expect(await getAuth().api.getSession({ headers: phone })).toBeNull();
    expect(await getAuth().api.getSession({ headers: computer })).not.toBeNull();
  });

  it("is tidied up as before when no notifications hang on it", async () => {
    await db().delete(pushDevice).where(eq(pushDevice.sessionId, phoneSession));
    await runOut(phoneSession);
    expect(await getAuth().api.getSession({ headers: phone })).toBeNull();
    expect(await db().$count(session, eq(session.id, phoneSession))).toBe(0);
  });
});

/** Every one of these finds the phone signed in, and once more after its sign-in ran out. */
describe.each([
  ["signed in", false],
  ["after the sign-in ran out", true],
])("ended on purpose, %s", (_, isOut) => {
  beforeEach(async () => {
    if (isOut) await runOut(phoneSession);
  });

  it("by signing out there", async () => {
    expect((await post("/sign-out", phone)).status).toBe(200);
    expect(await devices()).toEqual([computerSession]);
  });

  it("by ending that session from another one", async () => {
    expect((await post("/revoke-session", computer, { token: phoneToken })).status).toBe(200);
    expect(await devices()).toEqual([computerSession]);
  });

  it("by ending all sessions", async () => {
    expect((await post("/revoke-sessions", computer)).status).toBe(200);
    expect(await devices()).toEqual([]);
  });

  it("by a password reset with the emailed link", async () => {
    const token = randomBytes(18).toString("base64url").slice(0, 24);
    await db()
      .insert(verification)
      .values({
        identifier: createHash("sha256").update(`reset-password:${token}`).digest("base64url"),
        value: person.userId,
        expiresAt: new Date(Date.now() + 60_000),
      });
    const answer = await post("/reset-password", new Headers({ origin: ORIGIN }), {
      newPassword: "a brand new long password",
      token,
    });
    expect(answer.status).toBe(200);
    expect(await devices()).toEqual([]);
  });

  it("by a new password that ends the other sessions, and not by one that does not", async () => {
    const change = (currentPassword: string, newPassword: string, revokeOtherSessions: boolean) =>
      post("/change-password", computer, { currentPassword, newPassword, revokeOtherSessions });
    expect((await change(password, "a second long password", false)).status).toBe(200);
    expect(await devices()).toHaveLength(2);
    expect((await change("a second long password", password, true)).status).toBe(200);
    expect(await devices()).toEqual([]);
  });

  it("by the server command for a lost password", async () => {
    expect(await resetPassword({ email: person.email, disableTwoFactor: false })).toMatchObject({
      ok: true,
    });
    expect(await devices()).toEqual([]);
  });

  it("by an admin who signs the account out, or suspends it", async () => {
    const { userId } = person;
    const [admin] = await db()
      .insert(user)
      .values({ name: "Admin", email: `admin-${randomUUID()}@example.com` })
      .returning({ id: user.id });
    await signOutEverywhere({ actorUserId: admin!.id, userId });
    expect(await devices()).toEqual([]);

    const again = await signedInDevice(
      await getAuth().api.signInEmail({
        body: { email: person.email, password },
        returnHeaders: true,
      }),
    );
    if (isOut) await runOut(again.sessionId);
    await suspendUser({ actorUserId: admin!.id, userId, reason: "test" });
    expect(await devices()).toEqual([]);
  });

  it("with the account", async () => {
    await db().delete(user).where(eq(user.id, person.userId));
    expect(await devices()).toEqual([]);
  });
});

it("has no way to end only the sessions that still run, and forget the rest", async () => {
  expect((await post("/revoke-other-sessions", computer)).status).toBe(404);
});
