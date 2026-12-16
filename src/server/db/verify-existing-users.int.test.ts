import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getPool } from "./client";

const MIGRATION = path.resolve("src/server/db/migrations/0011_verify_existing_users.sql");

describe("migration 0011_verify_existing_users", () => {
  it("confirms accounts from before confirmation, and no account that skipped it", async () => {
    const statement = await readFile(MIGRATION, "utf8");
    const client = await getPool().connect();
    const tag = randomUUID();
    const result: Record<string, boolean> = {};
    try {
      // Rolled back at the end: the statement touches every user in the
      // shared test database, and other files' users must keep their state.
      await client.query("begin");
      const create = async (label: string, createdAt: string, withSession: boolean) => {
        const email = `${label}-${tag}@example.com`;
        const inserted = await client.query<{ id: string }>(
          `insert into "user" (name, email, email_verified, created_at)
           values ('Nova Lights', $1, false, $2) returning id`,
          [email, createdAt],
        );
        const id = inserted.rows[0]?.id;
        if (withSession) {
          await client.query(
            `insert into session (expires_at, token, user_id)
             values (now() + interval '1 day', $1, $2)`,
            [randomUUID(), id],
          );
        }
      };
      await create("before-release", "2026-12-01T00:00:00Z", false);
      await create("signed-in", "2026-12-20T00:00:00Z", true);
      await create("never-confirmed", "2026-12-20T00:00:00Z", false);
      await client.query(statement);
      const rows = await client.query<{ email: string; email_verified: boolean }>(
        `select email, email_verified from "user" where email like $1`,
        [`%-${tag}@example.com`],
      );
      for (const row of rows.rows) result[row.email.split(`-${tag}`)[0] ?? ""] = row.email_verified;
    } finally {
      await client.query("rollback");
      client.release();
    }
    expect(result).toEqual({
      "before-release": true,
      "signed-in": true,
      "never-confirmed": false,
    });
  });
});
