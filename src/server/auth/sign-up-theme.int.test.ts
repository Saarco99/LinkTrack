import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";
import { SITE_THEME_COOKIE } from "@/server/domain/site-theme";
import { getAppearance } from "@/server/repositories/appearance";

// An open instance without a mailer, for this file only, as in sign-up-time-zone.int.test.ts.
Object.assign(process.env, { ALLOW_SIGNUP: "true" });
for (const name of Object.keys(process.env)) {
  if (name.startsWith("SYSTEM_SMTP_") || name === "SYSTEM_MAIL_FROM") delete process.env[name];
}
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");

vi.setConfig({ testTimeout: 30_000 });

async function themeAfterSignUp(cookie?: string) {
  const site = process.env.APP_URL ?? "";
  const email = `theme-${randomUUID()}@example.com`;
  const response = await getAuth().handler(
    new Request(`${site}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: site, ...(cookie && { cookie }) },
      body: JSON.stringify({ name: "Benno K.", email, password: "correct horse battery staple" }),
    }),
  );
  expect(response.status).toBe(200);
  const [row] = await db().select({ id: user.id }).from(user).where(eq(user.email, email));
  if (!row) throw new Error("the account was not made");
  return (await getAppearance(row.id)).theme;
}

describe("a new account's theme", () => {
  it("is light for somebody who signed up on the light page", async () => {
    expect(await themeAfterSignUp(`${SITE_THEME_COOKIE}=light`)).toBe("daylight");
  });

  it("is Studio for everybody else, whatever the cookie holds", async () => {
    expect(await themeAfterSignUp()).toBe("studio");
    expect(await themeAfterSignUp(`${SITE_THEME_COOKIE}=dark`)).toBe("studio");
    expect(await themeAfterSignUp(`${SITE_THEME_COOKIE}=daylight%3B%7D`)).toBe("studio");
  });
});
