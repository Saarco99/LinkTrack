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
  target.pathname = target.pathname.replace(/_test$/, "_inbox_upgrade_test");
  process.env.DATABASE_URL = target.toString();
  return target.toString();
});

const MIGRATIONS = path.resolve("src/server/db/migrations");

/** The migrations as they were before chats existed. */
function migrationsBeforeChats(): string {
  const file = readdirSync(MIGRATIONS).find((name) => name.endsWith("_pool_inbox.sql"));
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

const [workspace, first, second, writes, open, likes, removed, admin] = Array.from(
  { length: 8 },
  () => randomUUID(),
) as [string, string, string, string, string, string, string, string];
const comment = randomUUID();
const DAY = (day: number) => new Date(Date.UTC(2026, 11, day, 12));

beforeAll(async () => {
  await recreateTestDatabase(url, "_test");
  const older = migrationsBeforeChats();
  await applyMigrations(url, older);
  rmSync(older, { recursive: true, force: true });

  await query("insert into workspace (id, name) values ($1, 'Nova Lights')", [workspace]);
  for (const [id, name] of [
    [writes, "Mara"],
    [open, "Jo"],
    [likes, "Kaya"],
    [removed, "Rosa"],
    [admin, "Admin"],
  ]) {
    await query(`insert into "user" (id, name, email) values ($1, $2, $3)`, [
      id,
      name,
      `${id}@example.com`,
    ]);
    await query("insert into listener_profile (user_id, public_name, role) values ($1, $2, 'dj')", [
      id,
      name,
    ]);
  }
  for (const [id, title] of [
    [first, "Night Drive"],
    [second, "Low Tide"],
  ]) {
    const track = randomUUID();
    await query("insert into track (id, workspace_id, title) values ($1, $2, $3)", [
      track,
      workspace,
      title,
    ]);
    await query(
      `insert into pool_entry (id, workspace_id, track_id, title, genres, ends_at)
       values ($1, $2, $3, $4, '{techno}', now() + interval '7 days')`,
      [id, workspace, track, title],
    );
  }
  const react = (
    entry: string,
    userId: string,
    row: {
      id?: string;
      likedAt?: Date;
      contactAt?: Date;
      comment?: string;
      commentedAt?: Date;
      removedAt?: Date;
    },
  ) =>
    query(
      `insert into pool_reaction
         (id, workspace_id, entry_id, user_id, liked_at, contact_at, comment, commented_at, comment_removed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        row.id ?? randomUUID(),
        workspace,
        entry,
        userId,
        row.likedAt,
        row.contactAt,
        row.comment,
        row.commentedAt,
        row.removedAt,
      ],
    );
  await react(first, writes, {
    id: comment,
    likedAt: DAY(1),
    comment: "Great drop.",
    commentedAt: DAY(2),
  });
  await react(second, writes, { contactAt: DAY(4), comment: "Again!", commentedAt: DAY(3) });
  await react(first, open, { contactAt: DAY(5) });
  await react(first, likes, { likedAt: DAY(1) });
  await react(first, removed, { removedAt: DAY(6) });

  const report = (entry: string, writer: string | null, words: string | null, about = true) =>
    query(
      `insert into pool_report
         (workspace_id, entry_id, reporter_user_id, reason, about_comment, comment_user_id, comment)
       values ($1, $2, $3, 'misleading', $4, $5, $6)`,
      [workspace, entry, admin, about, writer, words],
    );
  await report(first, writes, "Great drop.");
  await report(second, writes, "Older words.");
  await report(first, null, null, false);
  await query(
    "insert into admin_audit_event (action, target_type) values ('pool_comment_deleted', 'user')",
  );

  await applyMigrations(url);
});

it("makes one chat of everything a listener gave to one artist", async () => {
  const chats = await query(
    `select listener_user_id, created_at, last_message_at, listener_read_at, artist_read_at,
       email_shared_at from pool_chat order by last_message_at`,
  );
  expect(chats).toEqual([
    {
      listener_user_id: writes,
      created_at: DAY(2),
      last_message_at: DAY(3),
      listener_read_at: DAY(3),
      artist_read_at: null,
      email_shared_at: DAY(4),
    },
    {
      listener_user_id: open,
      created_at: DAY(5),
      last_message_at: DAY(5),
      listener_read_at: null,
      artist_read_at: null,
      email_shared_at: DAY(5),
    },
  ]);
  expect(
    await query(
      `select pool_message.id, listener_user_id, entry_id, from_artist, body, pool_message.created_at
       from pool_message join pool_chat on pool_chat.id = chat_id order by pool_message.created_at`,
    ),
  ).toMatchObject([
    {
      id: comment,
      listener_user_id: writes,
      entry_id: first,
      body: "Great drop.",
      from_artist: false,
      created_at: DAY(2),
    },
    { listener_user_id: writes, entry_id: second, body: "Again!", created_at: DAY(3) },
  ]);
});

it("keeps what was pressed, and no empty row", async () => {
  expect(await query("select user_id, liked_at from pool_reaction order by user_id")).toEqual(
    [writes, likes].sort().map((userId) => ({ user_id: userId, liked_at: DAY(1) })),
  );
});

it("turns reports about comments into reports about messages", async () => {
  const reports = await query(
    `select about_message, entry_id, message, message_id, writer_user_id, message_from_artist
     from pool_report order by about_message desc, message`,
  );
  expect(reports).toEqual([
    {
      about_message: true,
      entry_id: null,
      message: "Great drop.",
      message_id: comment,
      writer_user_id: writes,
      message_from_artist: false,
    },
    // The listener changed the words since: nobody reported the new ones.
    {
      about_message: true,
      entry_id: null,
      message: "Older words.",
      message_id: null,
      writer_user_id: writes,
      message_from_artist: false,
    },
    {
      about_message: false,
      entry_id: first,
      message: null,
      message_id: null,
      writer_user_id: null,
      message_from_artist: null,
    },
  ]);
  expect(await query("select action from admin_audit_event")).toEqual([
    { action: "pool_message_deleted" },
  ]);
});

it("keeps a message whose track is deleted, without the track", async () => {
  await query("delete from track where title = 'Night Drive'");
  expect(await query("select entry_id, body from pool_message where id = $1", [comment])).toEqual([
    { entry_id: null, body: "Great drop." },
  ]);
});
