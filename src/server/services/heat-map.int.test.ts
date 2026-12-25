import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  browserHeaders,
  createListenFixture,
  memberHeaders,
  type ListenFixture,
} from "@tests/integration/listening-fixtures";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { listenSession, track, trackAudio } from "@/server/db/schema";
import type { Beacon } from "@/server/domain/listening/beacon";
import { loadListeningHeatMap } from "./heat-map";
import { acceptBeacon } from "./listening";

const SECOND = 1000;

/** A page render followed by beacons, the way the browser sends them. */
function visit(fixture: ListenFixture, renderedAt = new Date()) {
  const sid = signListenSession(fixture.linkId, renderedAt);
  const send = (
    beacon: Partial<Omit<Beacon, "sid">>,
    options: { secondsLater?: number; headers?: Headers } = {},
  ) =>
    acceptBeacon({
      token: fixture.token,
      body: { sid, visible: true, events: [], listenedMs: 0, ...beacon },
      headers: options.headers ?? browserHeaders(),
      now: new Date(renderedAt.getTime() + (options.secondsLater ?? 1) * SECOND),
    });
  return { sessionId: sid.split(".")[0] ?? "", send };
}

/** A visit that plays and reports `runs` once the time for them has passed. */
async function listen(
  fixture: ListenFixture,
  runs: NonNullable<Beacon["heard"]>,
  headers?: Headers,
  heardLengthMs?: number,
) {
  const { send } = visit(fixture);
  const listenedMs = runs.reduce((sum, [start, end, passes]) => sum + (end - start) * passes, 0);
  await send({ events: ["page_view"] }, headers ? { headers } : {});
  await send(
    {
      events: ["play_start"],
      listenedMs,
      heard: runs,
      ...(heardLengthMs ? { heardLengthMs } : {}),
    },
    { secondsLater: listenedMs / SECOND + 2, ...(headers ? { headers } : {}) },
  );
}

async function heardOf(linkId: string) {
  const rows = await db()
    .select({ heard: listenSession.heard })
    .from(listenSession)
    .where(eq(listenSession.listenLinkId, linkId));
  return rows.map((row) => row.heard);
}

describe("acceptBeacon: heard parts", () => {
  it("stores the heard parts of a real play, replacing them with newer ones", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send } = visit(fixture);
    await send({ events: ["page_view"] });
    await send(
      { events: ["play_start"], listenedMs: 30_000, heard: [[0, 30_000, 1]] },
      { secondsLater: 32 },
    );
    expect(await heardOf(fixture.linkId)).toEqual([[[0, 30_000, 1]]]);

    await send(
      {
        listenedMs: 50_000,
        heard: [
          [0, 10_000, 1],
          [10_000, 30_000, 2],
        ],
      },
      { secondsLater: 52 },
    );
    // A late, older beacon does not undo it.
    await send({ listenedMs: 30_000, heard: [[0, 30_000, 1]] }, { secondsLater: 53 });
    expect(await heardOf(fixture.linkId)).toEqual([
      [
        [0, 10_000, 1],
        [10_000, 30_000, 2],
      ],
    ]);
  });

  it("stores nothing without a play, or for more than was listened", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send } = visit(fixture);
    await send({ events: ["page_view"] });
    // A seek without play: no play start, so no heard parts.
    await send({ listenedMs: 0, heard: [[200_000, 210_000, 1]] }, { secondsLater: 20 });
    expect(await heardOf(fixture.linkId)).toEqual([null]);

    await send({ events: ["play_start"], listenedMs: 10_000 }, { secondsLater: 30 });
    // Claims the whole track after ten seconds of listening.
    await send({ listenedMs: 10_000, heard: [[0, 300_000, 1]] }, { secondsLater: 31 });
    expect(await heardOf(fixture.linkId)).toEqual([null]);
  });

  it("stores nothing for a listen of five seconds or less", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    const { send } = visit(fixture);
    await send({ events: ["page_view"] });
    await send(
      { events: ["play_start"], listenedMs: 5000, heard: [[0, 5000, 1]] },
      { secondsLater: 10 },
    );
    expect(await heardOf(fixture.linkId)).toEqual([null]);
  });

  it("keeps the heard parts of someone who played the whole track twice", async () => {
    const fixture = await createListenFixture({ durationSeconds: 120 });
    await listen(fixture, [[0, 120_000, 2]]);
    expect(await heardOf(fixture.linkId)).toEqual([[[0, 120_000, 2]]]);
  });

  it("ignores the heard parts of bots and of the artist", async () => {
    const fixture = await createListenFixture({ durationSeconds: 300 });
    await listen(fixture, [[0, 30_000, 1]], browserHeaders({ "user-agent": "curl/8.7.1" }));
    await listen(fixture, [[0, 30_000, 1]], await memberHeaders(fixture.workspaceId));
    expect(await heardOf(fixture.linkId)).toEqual([]);
  });
});

describe("loadListeningHeatMap", () => {
  it("waits for three people, counts each person once, and splits by campaign", async () => {
    const first = await createListenFixture({ durationSeconds: 120 });
    const { workspaceId, trackId, campaignId } = first;
    const second = await createListenFixture({ workspaceId, reuse: { trackId, campaignId } });
    // The first person comes back for a second listen of the drop.
    await listen(first, [[0, 120_000, 1]]);
    await listen(first, [[60_000, 75_000, 1]]);
    await listen(second, [[0, 60_000, 1]]);

    const early = await loadListeningHeatMap(workspaceId, trackId, campaignId);
    expect(early?.map).toEqual({ kind: "not_enough", listeners: 2, needed: 3, leftOut: 0 });

    // The same contact in another campaign of the track is still one person
    // on the track page; a new contact there is a third.
    const again = await createListenFixture({
      workspaceId,
      reuse: { trackId, contactId: first.contactId },
    });
    await listen(again, [[0, 30_000, 1]]);
    const third = await createListenFixture({
      workspaceId,
      reuse: { trackId, campaignId: again.campaignId },
    });
    await listen(third, [[30_000, 90_000, 1]]);

    const all = await loadListeningHeatMap(workspaceId, trackId);
    if (all?.map.kind !== "ready") throw new Error("expected a map");
    expect(all.map.listeners).toBe(3);
    expect(all.map.bins[10]).toMatchObject({ listeners: 2, replayers: 1 });
    expect(all.map.bins[45]).toMatchObject({ listeners: 3, replayers: 0 });
    expect(all.map.bins[65]).toMatchObject({ listeners: 2, replayers: 1 });
    expect(all.map.bins[100]).toMatchObject({ listeners: 1, replayers: 0 });
    expect(all.map.mostReplayed).toEqual({ startMs: 0, endMs: 30_000, replayers: 1 });

    const firstCampaign = await loadListeningHeatMap(workspaceId, trackId, campaignId);
    expect(firstCampaign?.map).toMatchObject({ kind: "not_enough", listeners: 2 });
  });

  it("leaves out visits that heard another edit than the uploaded file", async () => {
    // No typed length: the page's own link may be longer than the file.
    const first = await createListenFixture({ durationSeconds: null });
    const { workspaceId, trackId, campaignId } = first;
    const another = () => createListenFixture({ workspaceId, reuse: { trackId, campaignId } });
    for (const fixture of [first, await another(), await another()]) {
      await listen(fixture, [[0, 60_000, 1]], undefined, 240_000);
    }
    await listen(await another(), [[0, 60_000, 1]], undefined, 360_000);

    // Without an upload there is no waveform to be wrong about.
    await db().update(track).set({ durationSeconds: 240 }).where(eq(track.id, trackId));
    const before = await loadListeningHeatMap(workspaceId, trackId);
    expect(before?.map).toMatchObject({ kind: "ready", listeners: 4, leftOut: 0 });

    await db().insert(trackAudio).values({
      workspaceId,
      trackId,
      storageKey: crypto.randomUUID(),
      originalName: "night-drive.wav",
      contentType: "audio/wav",
      sizeBytes: 1000,
      durationMs: 240_000,
    });
    const after = await loadListeningHeatMap(workspaceId, trackId);
    expect(after?.map).toMatchObject({ kind: "ready", listeners: 3, leftOut: 1 });
  });

  it("stays inside the workspace", async () => {
    const fixture = await createListenFixture({ durationSeconds: 120 });
    await listen(fixture, [[0, 60_000, 1]]);
    const other = await createWorkspace("Other");
    expect(await loadListeningHeatMap(other, fixture.trackId)).toBeNull();
    const own = await loadListeningHeatMap(fixture.workspaceId, fixture.trackId);
    expect(own?.map).toMatchObject({ kind: "not_enough", listeners: 1 });
  });
});
