import { createHash, randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { rateLimit, session, user, verification } from "@/server/db/schema";

// The instance mailer points at Mailpit for this file only. Set before the
// first env() read, and the cached auth instance is dropped, so this file's
// auth is built with the mailer on (vitest runs each file in its own module
// graph, but globalThis can outlive one).
// Mailpit accepts any login but, like most servers, asks for one.
Object.assign(process.env, {
  ALLOW_SIGNUP: "true",
  SYSTEM_SMTP_HOST: MAILPIT_SMTP_HOST,
  SYSTEM_SMTP_PORT: String(MAILPIT_SMTP_PORT),
  SYSTEM_SMTP_SECURITY: "none",
  SYSTEM_SMTP_USERNAME: "accounts@example.com",
  SYSTEM_SMTP_PASSWORD: "mailpit-accepts-any-password",
  SYSTEM_MAIL_FROM: "accounts@example.com",
});
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;

const { getAuth } = await import("@/server/auth/auth");

// Password hashing (scrypt) and the wait for Mailpit add up past the default.
vi.setConfig({ testTimeout: 30_000 });

// Fictional data only (CLAUDE.md §9).
const PASSWORD = "correct horse battery staple";
const caught: string[] = [];
afterAll(() => deleteMessages(caught));

const newAddress = () => `artist-${randomUUID()}@example.com`;

async function caughtMessage(address: string, subject: string) {
  const message = await waitForMessage(`to:"${address}" subject:"${subject}"`);
  caught.push(message.id);
  return message;
}

function linkIn(text: string): string {
  const match = /https?:\/\/\S+/.exec(text);
  if (!match) throw new Error("no link in the email");
  return match[0];
}

async function signUp(email: string) {
  return getAuth().api.signUpEmail({ body: { name: "Nova Lights", email, password: PASSWORD } });
}

async function storedUser(email: string) {
  const [row] = await db()
    .select({ id: user.id, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.email, email));
  return row;
}

describe("sign-up with the instance mailer", () => {
  beforeAll(() => {
    expect(process.env.SYSTEM_SMTP_HOST).toBe(MAILPIT_SMTP_HOST);
  });

  it("gives no session until the address is confirmed through the emailed link", async () => {
    const email = newAddress();
    // No callback asked for: the emailed link still leads to the confirmation page.
    const result = await signUp(email);
    expect(result.token).toBeNull();
    expect(await storedUser(email)).toMatchObject({ emailVerified: false });
    const first = await caughtMessage(email, "Confirm your email for LinkTrack");
    expect(first.headers.From).toEqual(["LinkTrack <accounts@example.com>"]);
    await deleteMessages([first.id]);

    // The right password before confirming: refused, with a fresh link.
    await expect(
      getAuth().api.signInEmail({ body: { email, password: PASSWORD } }),
    ).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
    const message = await caughtMessage(email, "Confirm your email for LinkTrack");
    const link = new URL(linkIn(message.text));
    expect(link.pathname).toBe("/api/auth/verify-email");
    expect(link.searchParams.get("callbackURL")).toBe("/email-verified");

    const response = await getAuth().handler(new Request(link));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/email-verified");
    // The link confirms the address only: the artist signs in next.
    expect(response.headers.get("set-cookie") ?? "").not.toMatch(/session_token=/);
    expect(await storedUser(email)).toMatchObject({ emailVerified: true });

    const signedIn = await getAuth().api.signInEmail({ body: { email, password: PASSWORD } });
    expect(signedIn.token).toBeTruthy();
  });

  it("still asks for the second factor after a confirmation link", async () => {
    // An account from before the instance had a mailer can have 2FA on and an
    // unconfirmed address: confirming it must not open a session.
    const email = newAddress();
    await signUp(email);
    await caughtMessage(email, "Confirm your email for LinkTrack");
    await db().update(user).set({ twoFactorEnabled: true }).where(eq(user.email, email));
    await expect(
      getAuth().api.signInEmail({ body: { email, password: PASSWORD } }),
    ).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
    const link = linkIn((await caughtMessage(email, "Confirm your email for LinkTrack")).text);

    const response = await getAuth().handler(new Request(link));
    expect(response.headers.get("set-cookie") ?? "").not.toMatch(/session_token=/);
    const userId = (await storedUser(email))?.id ?? "";
    expect(await db().select().from(session).where(eq(session.userId, userId))).toEqual([]);

    const signedIn = await getAuth().api.signInEmail({ body: { email, password: PASSWORD } });
    expect(signedIn).toMatchObject({ twoFactorRedirect: true });
    expect(await db().select().from(session).where(eq(session.userId, userId))).toEqual([]);
  });

  it("answers a taken address like a new one and emails its owner instead", async () => {
    const email = newAddress();
    await signUp(email);
    await caughtMessage(email, "Confirm your email for LinkTrack");
    const first = await storedUser(email);

    const again = await signUp(email);
    expect(again.token).toBeNull();
    const message = await caughtMessage(email, "Your LinkTrack account");
    expect(message.text).toContain("http://localhost:3000/forgot-password");
    expect(await storedUser(email)).toEqual(first);
  });

  it("refuses a used confirmation link with an error on the confirmation page", async () => {
    const email = newAddress();
    await signUp(email);
    const link = linkIn((await caughtMessage(email, "Confirm your email for LinkTrack")).text);
    await getAuth().handler(new Request(link));

    const forged = new URL(link);
    forged.searchParams.set("token", "not-a-real-token");
    const response = await getAuth().handler(new Request(forged));
    expect(response.headers.get("location")).toBe("/email-verified?error=INVALID_TOKEN");
  });
});

describe("password reset by email", () => {
  async function verifiedArtist() {
    const email = newAddress();
    await signUp(email);
    const link = linkIn((await caughtMessage(email, "Confirm your email for LinkTrack")).text);
    await getAuth().handler(new Request(link));
    return email;
  }

  it("emails a one-time link, sets the new password and ends every session", async () => {
    const email = await verifiedArtist();
    await getAuth().api.signInEmail({ body: { email, password: PASSWORD } });
    const userId = (await storedUser(email))?.id ?? "";
    expect(
      (await db().select().from(session).where(eq(session.userId, userId))).length,
    ).toBeGreaterThan(0);

    // No redirect asked for: the emailed link still leads to the reset page.
    await getAuth().api.requestPasswordReset({ body: { email } });
    const message = await caughtMessage(email, "Reset your LinkTrack password");
    const callback = await getAuth().handler(new Request(linkIn(message.text)));
    const location = new URL(callback.headers.get("location") ?? "", "http://localhost:3000");
    expect(location.pathname).toBe("/reset-password");
    const token = location.searchParams.get("token") ?? "";
    expect(token).toMatch(/^[A-Za-z0-9]{24}$/);
    // Only a hash of the token is stored.
    const stored = await db()
      .select({ identifier: verification.identifier })
      .from(verification)
      .where(like(verification.identifier, `%${token}%`));
    expect(stored).toEqual([]);
    const hashed = createHash("sha256").update(`reset-password:${token}`).digest("base64url");
    expect(
      await db()
        .select({ value: verification.value })
        .from(verification)
        .where(eq(verification.identifier, hashed)),
    ).toEqual([{ value: userId }]);

    const newPassword = "a brand new long password";
    await getAuth().api.resetPassword({ body: { newPassword, token } });
    expect(await db().select().from(session).where(eq(session.userId, userId))).toEqual([]);
    await expect(
      getAuth().api.signInEmail({ body: { email, password: PASSWORD } }),
    ).rejects.toMatchObject({ body: { code: "INVALID_EMAIL_OR_PASSWORD" } });
    await getAuth().api.signInEmail({ body: { email, password: newPassword } });

    await expect(
      getAuth().api.resetPassword({ body: { newPassword: "yet another long password", token } }),
    ).rejects.toMatchObject({ body: { code: "INVALID_TOKEN" } });
  });

  it("answers an unknown address the same way and sends nothing", async () => {
    const email = newAddress();
    const result = await getAuth().api.requestPasswordReset({
      body: { email, redirectTo: "/reset-password" },
    });
    expect(result).toMatchObject({ status: true });
    await expect(waitForMessage(`to:"${email}"`, 1_500)).rejects.toThrow(/no message/);
  });
});

describe("auth rate limits", () => {
  it("counts per client IP in Postgres and stops the fourth reset request", async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const request = () =>
      getAuth().handler(
        new Request("http://localhost:3000/api/auth/request-password-reset", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-forwarded-for": ip,
          },
          body: JSON.stringify({ email: newAddress(), redirectTo: "/reset-password" }),
        }),
      );
    const statuses = [];
    for (let attempt = 0; attempt < 4; attempt += 1) statuses.push((await request()).status);
    expect(statuses).toEqual([200, 200, 200, 429]);

    const rows = await db()
      .select({ key: rateLimit.key, count: rateLimit.count })
      .from(rateLimit)
      .where(like(rateLimit.key, `${ip}|%`));
    expect(rows).toEqual([{ key: `${ip}|/request-password-reset`, count: 3 }]);
  });
});
