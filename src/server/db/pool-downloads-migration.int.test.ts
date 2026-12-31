import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, expect, it, vi } from "vitest";
import { applyMigrations, recreateTestDatabase } from "@tests/support/database";
import { getPool } from "./client";

// This file owns a database of its own, as in releases-migration.int.test.ts.
const url = vi.hoisted(() => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  target.pathname = target.pathname.replace(/_test$/, "_downloads_upgrade_test");
  process.env.DATABASE_URL = target.toString();
  return target.toString();
});

const MIGRATIONS = path.resolve("src/server/db/migrations");

/** The migrations as they were before the pool had downloads. */
function migrationsBeforeDownloads(): string {
  const file = readdirSync(MIGRATIONS).find((name) => name.endsWith("_pool_downloads.sql"));
  if (!file) throw new Error("migration not found");
  const folder = mkdtempSync(path.join(tmpdir(), "linktrack-migrations-"));
  cpSync(MIGRATIONS, folder, { recursive: true });
  const journalPath = path.join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  const at = journal.entries.findIndex(({ tag }) => `${tag}.sql` === file);
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }));
  return folder;
}

const query = async <Row extends object>(text: string, values: unknown[] = []) =>
  (await getPool().query<Row>(text, values)).rows;

beforeAll(async () => {
  await recreateTestDatabase(url, "_test");
  const older = migrationsBeforeDownloads();
  await applyMigrations(url, older);
  rmSync(older, { recursive: true, force: true });

  const workspace = randomUUID();
  await query("insert into workspace (id, name) values ($1, 'Nova Lights')", [workspace]);
  for (const [title, takesMessages] of [
    ["Night Drive", true],
    ["Low Tide", false],
  ]) {
    const track = randomUUID();
    await query("insert into track (id, workspace_id, title) values ($1, $2, $3)", [
      track,
      workspace,
      title,
    ]);
    await query(
      `insert into pool_entry (workspace_id, track_id, title, genres, ends_at, takes_messages)
       values ($1, $2, $3, '{techno}', now() + interval '7 days', $4)`,
      [workspace, track, title, takesMessages],
    );
  }
  await applyMigrations(url);
});

it("lets listeners ask for what was in before, but not where the artist takes no messages", async () => {
  expect(await query("select title, downloads from pool_entry order by title")).toEqual([
    { title: "Low Tide", downloads: "nobody" },
    { title: "Night Drive", downloads: "ask" },
  ]);
});
