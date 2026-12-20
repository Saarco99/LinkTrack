import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";

// An open server with plans on, for this file only: set before the first
// env() read, and the cached auth instance is dropped.
Object.assign(process.env, { ALLOW_SIGNUP: "true", PLANS_ENABLED: "true" });
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;

const { getAuth } = await import("@/server/auth/auth");

const signUp = (email: string) =>
  getAuth().api.signUpEmail({
    body: { name: "Nova Lights", email, password: "correct horse battery staple" },
  });

describe("sign-up with plans on", () => {
  it("refuses a throwaway address with its own code and makes no account", async () => {
    const email = `nova-${randomUUID()}@mailinator.com`;
    await expect(signUp(email)).rejects.toMatchObject({ body: { code: "DISPOSABLE_EMAIL" } });
    expect(await db().select().from(user).where(eq(user.email, email))).toEqual([]);
  });

  it("takes a real mailbox", async () => {
    const email = `nova-${randomUUID()}@example.com`;
    expect((await signUp(email)).user.email).toBe(email);
  });
});
