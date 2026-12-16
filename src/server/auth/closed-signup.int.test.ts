import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MAILPIT_SMTP_HOST, MAILPIT_SMTP_PORT, waitForMessage } from "@tests/support/mailpit";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";

// A closed instance with a mailer, for this file only: set before the first
// env() read, and the cached auth instance is dropped.
Object.assign(process.env, {
  ALLOW_SIGNUP: "false",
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
const { currentSignUpDecision } = await import("@/server/services/workspaces");

vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = "correct horse battery staple";

describe("sign-up on a closed instance with a mailer", () => {
  const ownerEmail = `owner-${randomUUID()}@example.com`;

  beforeAll(async () => {
    // The instance already has an owner (fictional).
    await db().insert(user).values({ name: "Nova Lights", email: ownerEmail, emailVerified: true });
  });

  it("is closed, which the sign-up page asks before showing the form", async () => {
    expect(await currentSignUpDecision()).toEqual({ allowed: false, reason: "signup_closed" });
  });

  it("creates no account for a new address and sends it nothing", async () => {
    const email = `stranger-${randomUUID()}@example.com`;
    // Better Auth hides the refusal behind its usual answer (no enumeration).
    const result = await getAuth().api.signUpEmail({
      body: { name: "Someone Else", email, password: PASSWORD },
    });
    expect(result.token).toBeNull();
    expect(await db().select().from(user).where(eq(user.email, email))).toEqual([]);
    await expect(waitForMessage(`to:"${email}"`, 1_500)).rejects.toThrow(/no message/);
  });

  it("does not email the owner of a taken address", async () => {
    const result = await getAuth().api.signUpEmail({
      body: { name: "Someone Else", email: ownerEmail, password: PASSWORD },
    });
    expect(result.token).toBeNull();
    await expect(waitForMessage(`to:"${ownerEmail}"`, 1_500)).rejects.toThrow(/no message/);
  });
});
