import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { testUtils } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import * as schema from "@/server/db/schema";
import { E2E_AUTH_SECRET, E2E_BASE_URL, E2E_DATABASE_URL } from "../config";

/**
 * Feature specs start signed in as a fresh workspace member. auth.spec.ts covers
 * the sign-in form itself; going through it here as well would spend the
 * per-IP sign-in limit (5 a minute) that auth.spec.ts already uses up.
 *
 * The member is written straight to the e2e database, and Better Auth's own
 * test-utils plugin creates the session and signs its cookie. The plugin lives
 * only in this test-only auth instance, never in the app's auth config. On an
 * empty database the member becomes the owner.
 */
export async function signInAsNewMember(page: Page): Promise<void> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 2 });
  try {
    const userId = await insertMember(pool);
    const auth = betterAuth({
      baseURL: process.env.E2E_EXTERNAL_BASE_URL ?? E2E_BASE_URL,
      secret: E2E_AUTH_SECRET,
      database: drizzleAdapter(drizzle({ client: pool, schema, casing: "snake_case" }), {
        provider: "pg",
        schema,
      }),
      advanced: { cookiePrefix: AUTH_COOKIE_PREFIX, database: { generateId: "uuid" } },
      telemetry: { enabled: false },
      plugins: [testUtils()],
    });
    const { test } = await auth.$context;
    await page.context().addCookies(await test.getCookies({ userId }));
  } finally {
    await pool.end();
  }

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function insertMember(pool: Pool): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const existing = await client.query<{ id: string }>(
      "select id from workspace order by created_at limit 1",
    );
    let workspaceId = existing.rows[0]?.id;
    let role = "member";
    if (!workspaceId) {
      const created = await client.query<{ id: string }>(
        "insert into workspace (name) values ('E2E workspace') returning id",
      );
      workspaceId = created.rows[0]?.id;
      role = "owner";
    }
    const user = await client.query<{ id: string }>(
      `insert into "user" (name, email) values ('Robin Example', $1) returning id`,
      [`member-${randomUUID()}@example.com`],
    );
    const userId = user.rows[0]?.id;
    if (!userId || !workspaceId) throw new Error("could not create the e2e member");
    await client.query(
      "insert into workspace_member (workspace_id, user_id, role) values ($1, $2, $3)",
      [workspaceId, userId, role],
    );
    await client.query("commit");
    return userId;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** These specs write to the database directly, so they need to know which one. */
export const canReachDatabase =
  !process.env.E2E_EXTERNAL_BASE_URL ||
  Boolean(process.env.E2E_DATABASE_URL && process.env.E2E_AUTH_SECRET);
