import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { createArtist, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { poolChart, poolEntry, poolNotification } from "@/server/db/schema";
import { CHART_IS_SHOWN } from "@/server/domain/pool-chart";
import * as listeners from "./listeners";
import { putInPool } from "./pool";
import { poolPlaces } from "./pool-chart";
import { feedTracks } from "./pool-feed";
import { countNew, listNews, makePoolNews } from "./pool-news";

/*
 * While nobody sees the Top 10 (#397). The tests about the chart itself turn it
 * on again for themselves, so that it still works on the day it comes back.
 */
beforeEach(async () => {
  vi.spyOn(listeners, "poolIsOff").mockReturnValue(false);
  await db().delete(poolEntry);
});
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function firstInTheChart() {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId, "Night Drive");
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  const { id: entryId, workspaceId } = entry!;
  await db()
    .insert(poolChart)
    .values({ entryId, workspaceId, points: 12, workedOutAt: new Date() });
  return { ...artist, trackId, entryId };
}

it("is off", () => expect(CHART_IS_SHOWN).toBe(false));

it("tells the artist no place, in the feed or on the track's page", async () => {
  const { workspaceId, trackId, entryId, userId } = await firstInTheChart();
  expect(await poolPlaces(workspaceId, trackId)).toEqual([]);
  expect((await feedTracks(userId, [entryId]))[0]!.own).toMatchObject({ place: null });
});

it("makes no news of a place, and neither lists nor counts what was told before", async () => {
  const { workspaceId, entryId, userId } = await firstInTheChart();
  expect(await makePoolNews()).toBe(0);
  const told = { userId, workspaceId, entryId };
  await db()
    .insert(poolNotification)
    .values([
      { ...told, kind: "top_ten" },
      { ...told, kind: "listeners", number: 10 },
    ]);
  const { news } = await listNews(userId, 1);
  expect(news.map(({ kind }) => kind)).toEqual(["listeners"]);
  expect(await countNew({ userId, workspaceId })).toMatchObject({ notifications: 1 });
});
