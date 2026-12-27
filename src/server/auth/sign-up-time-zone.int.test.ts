import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { user, workspace, workspaceMember } from "@/server/db/schema";

// An open instance without a mailer and with Google sign-in, for this file
// only, as in idle-sign-out.int.test.ts.
Object.assign(process.env, {
  ALLOW_SIGNUP: "true",
  GOOGLE_CLIENT_ID: "fake-client.apps.googleusercontent.example",
  GOOGLE_CLIENT_SECRET: "fake-client-secret",
});
for (const name of Object.keys(process.env)) {
  if (name.startsWith("SYSTEM_SMTP_") || name === "SYSTEM_MAIL_FROM") delete process.env[name];
}
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");

vi.setConfig({ testTimeout: 30_000 });
afterEach(() => {
  vi.unstubAllGlobals();
});

async function zoneAfterSignUp(extra: Record<string, unknown>): Promise<string | undefined> {
  const email = `zone-${randomUUID()}@example.com`;
  const body = { name: "Nova Lights", email, password: "correct horse battery staple", ...extra };
  await getAuth().api.signUpEmail({ body });
  return zoneOf(email);
}

/** Answers the one request that signing in with Google makes; any other fails the test. */
function stubGoogle(email: string) {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "https://accounts.google.com",
    aud: process.env.GOOGLE_CLIENT_ID,
    sub: randomUUID(),
    iat: now,
    exp: now + 3600,
    name: "Nova Lights",
    email,
    email_verified: true,
  };
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== "https://oauth2.googleapis.com/token")
      throw new Error(`unexpected request: ${url}`);
    return Response.json({
      access_token: "fake-access-token",
      expires_in: 3599,
      token_type: "Bearer",
      scope: "openid email profile",
      id_token: `${part({ alg: "RS256", kid: "fake" })}.${part(claims)}.fake`,
    });
  });
}

/** The button, Google's redirect back, and the account that comes out of it. */
async function zoneAfterGoogle(additionalData: Record<string, unknown>) {
  const email = `zone-${randomUUID()}@example.com`;
  stubGoogle(email);
  const site = process.env.APP_URL ?? "";
  const started = await getAuth().handler(
    new Request(`${site}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: site },
      body: JSON.stringify({ provider: "google", callbackURL: "/dashboard", additionalData }),
    }),
  );
  const { url } = (await started.json()) as { url: string };
  const consent = new URL(url);
  const back = new URL(`${site}/api/auth/callback/google`);
  back.searchParams.set("code", "fake-code");
  back.searchParams.set("state", consent.searchParams.get("state") ?? "");
  const cookie = started.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const returned = await getAuth().handler(new Request(back, { headers: { cookie } }));
  expect(returned.headers.get("location")).toMatch(/\/dashboard$/);
  return { zone: await zoneOf(email), consent };
}

async function zoneOf(email: string): Promise<string | undefined> {
  const [row] = await db()
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .innerJoin(workspaceMember, eq(workspaceMember.workspaceId, workspace.id))
    .innerJoin(user, eq(user.id, workspaceMember.userId))
    .where(eq(user.email, email));
  return row?.timeZone;
}

describe("a new account's time zone", () => {
  it("is the one the browser sent", async () => {
    expect(await zoneAfterSignUp({ timeZone: "America/New_York" })).toBe("America/New_York");
  });

  it("stays not chosen when none or a made-up one was sent", async () => {
    expect(await zoneAfterSignUp({})).toBe("UTC");
    expect(await zoneAfterSignUp({ timeZone: "Nowhere/City" })).toBe("UTC");
  });

  it("survives the trip to Google, which is not told", async () => {
    const { zone, consent } = await zoneAfterGoogle({ timeZone: "America/New_York" });
    expect(zone).toBe("America/New_York");
    expect(decodeURIComponent(consent.href)).not.toContain("New_York");
  });

  it("stays not chosen when the Google button sent none", async () => {
    expect((await zoneAfterGoogle({})).zone).toBe("UTC");
  });
});
