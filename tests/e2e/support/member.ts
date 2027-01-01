import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { testUtils } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import * as schema from "@/server/db/schema";
import {
  E2E_AUTH_SECRET,
  E2E_BASE_URL,
  E2E_DATABASE_URL,
  E2E_MAIL_BASE_URL,
  E2E_MAIL_DATABASE_URL,
} from "../config";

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
export async function signInAsNewMember(
  page: Page,
  options: {
    ownWorkspace?: boolean;
    secondInstance?: boolean;
    emailVerified?: boolean;
    name?: string;
  } = {},
): Promise<{ workspaceId: string; userId: string; email: string }> {
  const member = await withPool(options, (pool) =>
    insertMember(
      pool,
      options.ownWorkspace ?? false,
      options.emailVerified ?? false,
      options.name ?? "Robin Example",
    ),
  );
  await signInAs(page, member.userId, options);
  return member;
}

/** Signs in an account that is in the database already, such as the owner of a made-up page. */
export async function signInAs(
  page: Page,
  userId: string,
  options: { secondInstance?: boolean } = {},
): Promise<void> {
  const cookies = await withPool(options, async (pool) => {
    const auth = betterAuth({
      baseURL: options.secondInstance
        ? E2E_MAIL_BASE_URL
        : (process.env.E2E_EXTERNAL_BASE_URL ?? E2E_BASE_URL),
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
    return test.getCookies({ userId });
  });
  await page.context().addCookies(cookies);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function withPool<T>(
  options: { secondInstance?: boolean },
  work: (pool: Pool) => Promise<T>,
): Promise<T> {
  const pool = new Pool({
    connectionString: options.secondInstance ? E2E_MAIL_DATABASE_URL : E2E_DATABASE_URL,
    max: 2,
  });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

/**
 * `ownWorkspace` gives the member a workspace of their own, for specs that
 * need a clean one (such as "no email account yet"). The shared workspace is
 * always the oldest, so other specs keep using it.
 */
async function insertMember(
  pool: Pool,
  ownWorkspace: boolean,
  emailVerified: boolean,
  name: string,
): Promise<{ userId: string; workspaceId: string; email: string }> {
  const email = `member-${randomUUID()}@example.com`;
  const client = await pool.connect();
  try {
    await client.query("begin");
    const existing = ownWorkspace
      ? { rows: [] }
      : await client.query<{ id: string }>("select id from workspace order by created_at limit 1");
    let workspaceId: string | undefined = existing.rows[0]?.id;
    let role = "member";
    if (!workspaceId) {
      const created = await client.query<{ id: string }>(
        "insert into workspace (name) values ('E2E workspace') returning id",
      );
      workspaceId = created.rows[0]?.id;
      role = "owner";
    }
    const user = await client.query<{ id: string }>(
      `insert into "user" (name, email, email_verified) values ($1, $2, $3) returning id`,
      [name, email, emailVerified],
    );
    const userId = user.rows[0]?.id;
    if (!userId || !workspaceId) throw new Error("could not create the e2e member");
    await client.query(
      "insert into workspace_member (workspace_id, user_id, role) values ($1, $2, $3)",
      [workspaceId, userId, role],
    );
    await client.query("commit");
    return { userId, workspaceId, email };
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
