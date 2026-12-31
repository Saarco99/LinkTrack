import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { db, getPool } from "./client";

afterEach(() => vi.restoreAllMocks());

describe("a database that closes idle connections", () => {
  // A restart does that. Without a listener, Node ends the whole process.
  it("is logged, and the next query opens a new one", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const pool = getPool();
    const other = await pool.connect();
    const { rows } = await pool.query<{ pid: number }>("select pg_backend_pid() as pid");
    // The one that answered is idle now; `other` closes it, as the server would.
    await other.query("select pg_terminate_backend($1)", [rows[0]?.pid]);
    other.release();

    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith("the database closed an idle connection", {
        component: "database",
        code: "57P01",
      }),
    );
    await expect(pool.query("select 1 as one")).resolves.toMatchObject({ rows: [{ one: 1 }] });
  });
});

describe("a database that closes a connection in the middle of a transaction", () => {
  // Without a listener on the connection itself, Node ends the whole process.
  it("fails that transaction only", async () => {
    const pool = getPool();
    const broken = db().transaction(async (tx) => {
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      await pool.query("select pg_terminate_backend($1)", [rows[0]?.pid]);
      // Long enough for the closed connection to report itself between two queries.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await tx.execute(sql`select 1`);
    });
    await expect(broken).rejects.toThrow();
    await expect(pool.query("select 1 as one")).resolves.toMatchObject({ rows: [{ one: 1 }] });
  });
});
