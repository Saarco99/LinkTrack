import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";
import { createListenFixture, createReleaseFixture } from "@tests/integration/listening-fixtures";
import { getPool } from "./client";

const MIGRATION = path.resolve("src/server/db/migrations/0067_exact_heard_percent.sql");

type Runs = [number, number, number][];

async function session(
  client: PoolClient,
  { workspaceId, linkId }: { workspaceId: string; linkId: string },
  heard: Runs | null,
  lengthMs: number | null = null,
): Promise<string> {
  const id = randomUUID();
  await client.query(
    `insert into listen_session (id, workspace_id, listen_link_id, heard, heard_length_ms)
     values ($1, $2, $3, $4, $5)`,
    [id, workspaceId, linkId, heard && JSON.stringify(heard), lengthMs],
  );
  return id;
}

describe("migration 0067_exact_heard_percent", () => {
  it("raises earlier totals to the share really heard, and lowers none", async () => {
    // Every track is 300 seconds long.
    const short = await createListenFixture();
    const otherLength = await createListenFixture();
    const longer = await createListenFixture();
    const further = await createListenFixture();
    const unknown = await createListenFixture({ durationSeconds: null });
    const withoutMap = await createListenFixture();
    const release = await createReleaseFixture({ titles: ["Night Drive", "Slow Tide"] });
    const [first = "", second = ""] = release.trackIds;
    const statements = (await readFile(MIGRATION, "utf8")).split("--> statement-breakpoint");

    const client = await getPool().connect();
    try {
      // Rolled back at the end: the migration runs over the whole shared database.
      await client.query("begin");
      const stored = (linkId: string, percent: number) =>
        client.query("update listen_link set max_depth_percent = $2 where id = $1", [
          linkId,
          percent,
        ]);
      // The best visit counts, and a part played twice counts once.
      await session(client, short, [[0, 9000, 1]]);
      await session(client, short, [
        [0, 20_000, 2],
        [100_000, 122_000, 1],
      ]);
      await session(client, otherLength, [[0, 20_000, 1]], 100_000);
      // The file goes on after the 300 seconds the artist typed.
      await session(client, longer, [
        [0, 50_000, 1],
        [350_000, 400_000, 1],
      ]);
      await session(client, further, [[0, 60_000, 1]]);
      await stored(further.linkId, 75);
      await session(client, unknown, [[0, 60_000, 1]]);
      await session(client, withoutMap, null);
      const visit = await session(client, release, null);
      for (const [trackId, ms, percent] of [
        [first, 90_000, 25],
        [second, 6000, 0],
      ] as const) {
        await client.query(
          `insert into listen_session_track (workspace_id, listen_session_id, track_id, heard)
           values ($1, $2, $3, $4)`,
          [release.workspaceId, visit, trackId, JSON.stringify([[0, ms, 1]])],
        );
        await client.query(
          `insert into listen_link_track
             (workspace_id, listen_link_id, track_id, plays, max_depth_percent)
           values ($1, $2, $3, 1, $4)`,
          [release.workspaceId, release.linkId, trackId, percent],
        );
      }
      await stored(release.linkId, 12);

      for (const statement of statements) await client.query(statement);

      const percent = async (linkId: string) =>
        (
          await client.query<{ percent: number }>(
            "select max_depth_percent as percent from listen_link where id = $1",
            [linkId],
          )
        ).rows[0]?.percent;
      expect(await percent(short.linkId)).toBe(14);
      expect(await percent(otherLength.linkId)).toBe(20);
      expect(await percent(longer.linkId)).toBe(25);
      expect(await percent(further.linkId)).toBe(75);
      expect(await percent(unknown.linkId)).toBe(0);
      expect(await percent(withoutMap.linkId)).toBe(0);
      const tracks = await client.query<{ track_id: string; percent: number }>(
        `select track_id, max_depth_percent as percent from listen_link_track
         where listen_link_id = $1`,
        [release.linkId],
      );
      expect(Object.fromEntries(tracks.rows.map((row) => [row.track_id, row.percent]))).toEqual({
        [first]: 30,
        [second]: 2,
      });
      expect(await percent(release.linkId)).toBe(16);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});
