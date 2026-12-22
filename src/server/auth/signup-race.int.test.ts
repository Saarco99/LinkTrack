import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { testLicence } from "@tests/support/licence";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "@tests/support/mailpit";
import type { Auth } from "@/server/auth/auth";

// A licence with room for exactly one more account, for this file only. The
// database is shared with the other files, so the room is counted first, then
// set before the first env() read; the cached auth instance is dropped. The
// mailer is on, so a sign-up that loses the race is seen to get no email.
const counter = new pg.Client({ connectionString: process.env.DATABASE_URL });
await counter.connect();
const { rows } = await counter.query<{ count: string }>('select count(*) from "user"');
await counter.end();
const accountsBefore = Number(rows[0]?.count ?? 0);

Object.assign(process.env, {
  ALLOW_SIGNUP: "true",
  LINKTRACK_LICENCE: testLicence({ maxAccounts: accountsBefore + 1 }),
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
const { db } = await import("@/server/db/client");
const { user, workspaceMember } = await import("@/server/db/schema");
const { countUsers } = await import("@/server/services/workspaces");

vi.setConfig({ testTimeout: 60_000 });

const PASSWORD = "correct horse battery staple";

/**
 * Runs the sign-ups so that every one passes the first check (before the
 * account is saved) while no account is saved yet, which is the race the
 * locked second check exists for. Left to timing, a slower machine finishes
 * one sign-up before another starts: the late one is then refused by the
 * first check, and with a mailer Better Auth answers that refusal like a
 * success (no enumeration), so the race was not tested at all.
 *
 * A separate connection holds a lock on the user table that lets reads
 * through but makes every insert wait; it is let go once all of them wait.
 */
async function signUpAtTheSameMoment(emails: string[]) {
  const gate = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await gate.connect();
  try {
    await gate.query("begin");
    await gate.query('lock table "user" in exclusive mode');
    const results = Promise.allSettled(
      emails.map((email) =>
        getAuth().api.signUpEmail({ body: { name: "Nova Lights", email, password: PASSWORD } }),
      ),
    );
    await waitForInsertsBlocked(gate, emails.length);
    await gate.query("commit");
    return await results;
  } finally {
    await gate.end();
  }
}

async function waitForInsertsBlocked(gate: pg.Client, expected: number): Promise<void> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const { rows } = await gate.query<{ waiting: number }>(
      `select count(*)::int as waiting from pg_locks
       where relation = '"user"'::regclass and not granted`,
    );
    const waiting = rows[0]?.waiting ?? 0;
    if (waiting >= expected) return;
    if (Date.now() > deadline) {
      throw new Error(`only ${waiting} of ${expected} sign-ups reached the insert`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("sign-ups at the same moment, with room for one more account", () => {
  it("let exactly one in and remove the others", async () => {
    // Fictional people (CLAUDE.md §9).
    const emails = Array.from({ length: 4 }, (_, i) => `racer-${i}-${randomUUID()}@example.com`);
    const results = await signUpAtTheSameMoment(emails);

    const refused = results.filter((result) => result.status === "rejected");
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of refused) {
      expect(result.reason).toMatchObject({ body: { code: "ACCOUNT_LIMIT" } });
    }
    expect(await countUsers()).toBe(accountsBefore + 1);

    const kept = await db()
      .select({ id: user.id, email: user.email })
      .from(user)
      .where(inArray(user.email, emails));
    expect(kept).toHaveLength(1);
    const [winner] = kept;
    if (!winner) throw new Error("no account was kept");
    const members = await db()
      .select({ userId: workspaceMember.userId })
      .from(workspaceMember)
      .where(inArray(workspaceMember.userId, [winner.id]));
    expect(members).toHaveLength(1);

    // Only the account that was kept is asked to confirm its address.
    const confirm = await waitForMessage(
      `to:"${winner.email}" subject:"Confirm your email for LinkTrack"`,
    );
    await deleteMessages([confirm.id]);
    for (const email of emails.filter((email) => email !== winner.email)) {
      await expect(waitForMessage(`to:"${email}"`, 1_500)).rejects.toThrow(/no message/);
    }
  });
});
