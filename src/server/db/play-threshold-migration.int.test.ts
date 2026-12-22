import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";
import { createListenFixture, createReleaseFixture } from "@tests/integration/listening-fixtures";
import { getPool } from "./client";

const MIGRATION = path.resolve("src/server/db/migrations/0048_play_needs_five_seconds.sql");

async function session(
  client: PoolClient,
  workspaceId: string,
  linkId: string,
  listenedMs: number,
  events: { type: string; trackId?: string }[],
  tracks: Record<string, number> = {},
): Promise<string> {
  const id = randomUUID();
  await client.query(
    `insert into listen_session (id, workspace_id, listen_link_id, listened_ms, heard)
     values ($1, $2, $3, $4, $5)`,
    [id, workspaceId, linkId, listenedMs, JSON.stringify([[0, listenedMs, 1]])],
  );
  for (const [trackId, ms] of Object.entries(tracks)) {
    await client.query(
      `insert into listen_session_track (workspace_id, listen_session_id, track_id, listened_ms, heard)
       values ($1, $2, $3, $4, $5)`,
      [workspaceId, id, trackId, ms, JSON.stringify([[0, ms, 1]])],
    );
  }
  for (const event of [{ type: "page_view" }, ...events]) {
    await client.query(
      `insert into listen_event (workspace_id, listen_session_id, type, track_id)
       values ($1, $2, $3, $4)`,
      [workspaceId, id, event.type, event.trackId ?? null],
    );
  }
  return id;
}

describe("migration 0048_play_needs_five_seconds", () => {
  it("removes plays of 5 seconds or less and lowers the totals to match", async () => {
    const single = await createListenFixture();
    const short = await createListenFixture({ durationSeconds: 10 });
    const release = await createReleaseFixture({ titles: ["Night Drive", "Slow Tide"] });
    const [first = "", second = ""] = release.trackIds;
    const statements = (await readFile(MIGRATION, "utf8")).split("--> statement-breakpoint");

    const client = await getPool().connect();
    try {
      // Rolled back at the end: the migration runs over the whole shared database.
      await client.query("begin");
      const play = [{ type: "play_start" }];
      const pressed = await session(client, single.workspaceId, single.linkId, 3000, play);
      await session(client, single.workspaceId, single.linkId, 5000, play);
      const heard = await session(client, single.workspaceId, single.linkId, 5001, play);
      await client.query(`update listen_link set plays = 3 where id = $1`, [single.linkId]);
      // A quarter of a 10-second track: depth implies the play, which stays.
      await session(client, short.workspaceId, short.linkId, 4000, [
        { type: "play_start" },
        { type: "progress_25" },
      ]);
      await client.query(`update listen_link set plays = 1 where id = $1`, [short.linkId]);

      const both = [
        { type: "play_start", trackId: first },
        { type: "play_start", trackId: second },
      ];
      await session(client, release.workspaceId, release.linkId, 6000, both, {
        [first]: 4000,
        [second]: 2000,
      });
      await session(client, release.workspaceId, release.linkId, 13_000, both, {
        [first]: 4000,
        [second]: 9000,
      });
      await client.query(`update listen_link set plays = 2 where id = $1`, [release.linkId]);
      for (const trackId of [first, second]) {
        await client.query(
          `insert into listen_link_track (workspace_id, listen_link_id, track_id, plays)
           values ($1, $2, $3, 2)`,
          [release.workspaceId, release.linkId, trackId],
        );
      }

      for (const statement of statements) await client.query(statement);

      const plays = async (linkId: string) =>
        (
          await client.query<{ plays: number }>(`select plays from listen_link where id = $1`, [
            linkId,
          ])
        ).rows[0]?.plays;
      expect(await plays(single.linkId)).toBe(1);
      expect(await plays(short.linkId)).toBe(1);
      expect(await plays(release.linkId)).toBe(1);

      const trackPlays = await client.query<{ track_id: string; plays: number }>(
        `select track_id, plays from listen_link_track where listen_link_id = $1`,
        [release.linkId],
      );
      expect(Object.fromEntries(trackPlays.rows.map((row) => [row.track_id, row.plays]))).toEqual({
        [first]: 0,
        [second]: 1,
      });

      const starts = await client.query<{ listen_session_id: string }>(
        `select e.listen_session_id from listen_event e
         join listen_session s on s.id = e.listen_session_id
         where s.listen_link_id = $1 and e.type = 'play_start'`,
        [single.linkId],
      );
      expect(starts.rows.map((row) => row.listen_session_id)).toEqual([heard]);
      const maps = await client.query<{ id: string; heard: unknown }>(
        `select id, heard from listen_session where id = any($1)`,
        [[pressed, heard]],
      );
      expect(Object.fromEntries(maps.rows.map((row) => [row.id, row.heard !== null]))).toEqual({
        [pressed]: false,
        [heard]: true,
      });
      // The opens stay.
      const views = await client.query(
        `select 1 from listen_event e join listen_session s on s.id = e.listen_session_id
         where s.listen_link_id = $1 and e.type = 'page_view'`,
        [single.linkId],
      );
      expect(views.rowCount).toBe(3);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});
