import { beforeEach, expect, it, vi } from "vitest";

const {
  findPrivatePools,
  streamPrivateTrack,
  streamPrivateArtwork,
  recordPrivateBeacon,
  chatFromPrivateTrack,
} = vi.hoisted(() => ({
  findPrivatePools: vi.fn(),
  streamPrivateTrack: vi.fn(),
  streamPrivateArtwork: vi.fn(),
  recordPrivateBeacon: vi.fn(),
  chatFromPrivateTrack: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://pool.example.com" }) }));
vi.mock("@/server/auth/session", () => ({ findPrivatePools }));
vi.mock("@/server/services/private-pool-sound", () => ({
  streamPrivateTrack,
  streamPrivateArtwork,
  recordPrivateBeacon,
}));
vi.mock("@/server/services/pool-chats", () => ({ chatFromPrivateTrack }));
vi.mock("@/server/services/listening-media", () => ({
  unavailableResponse: () => new Response(null, { status: 404 }),
}));

const audio = await import("./[poolId]/tracks/[placeId]/audio/route");
const artwork = await import("./[poolId]/tracks/[placeId]/artwork/route");
const beacon = await import("./beacon/route");
const chat = await import("./tracks/[placeId]/chat/route");

const POOL = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const PLACE = "0b6f2a53-64a0-4d5e-8a13-5f0f9a4c7d22";
const OURS = "https://pool.example.com";
const at = (poolId = POOL, placeId = PLACE) => ({ params: Promise.resolve({ poolId, placeId }) });
const get = (rest = "?v=upload-0a1b2c3d") =>
  new Request(`${OURS}/pool/private/${POOL}/tracks/${PLACE}/audio${rest}`, {
    headers: { range: "bytes=0-9" },
  });
const report = (body = '{"listenedMs":1}', origin = OURS) =>
  new Request(`${OURS}/pool/private/beacon`, {
    method: "POST",
    body,
    headers: { origin, "content-length": String(body.length) },
  });

beforeEach(() => {
  vi.resetAllMocks();
  findPrivatePools.mockResolvedValue({ user: { id: "mara" } });
  streamPrivateTrack.mockResolvedValue(new Response("sound"));
  streamPrivateArtwork.mockResolvedValue(new Response("picture"));
});

it("sends the sound and the picture of the address to whoever is signed in", async () => {
  expect((await audio.GET(get(), at())).status).toBe(200);
  expect(streamPrivateTrack).toHaveBeenCalledExactlyOnceWith({
    userId: "mara",
    poolId: POOL,
    placeId: PLACE,
    version: "upload-0a1b2c3d",
    range: "bytes=0-9",
    signal: expect.any(AbortSignal),
  });
  expect((await artwork.GET(get(), at())).status).toBe(200);
  expect(streamPrivateArtwork).toHaveBeenCalledExactlyOnceWith({
    userId: "mara",
    poolId: POOL,
    placeId: PLACE,
  });
});

it("asks for nothing without private pools, and for an address that is none", async () => {
  const refused = [
    await audio.GET(get(), at("night-crew")),
    await audio.GET(get(), at(POOL, "1 or 1=1")),
    await audio.GET(get(""), at()),
    await artwork.GET(get(), at("night-crew")),
    await artwork.GET(get(), at(POOL, "")),
  ];
  findPrivatePools.mockResolvedValue(null);
  refused.push(await audio.GET(get(), at()), await artwork.GET(get(), at()));
  expect(refused.map(({ status }) => status)).toEqual(refused.map(() => 404));
  expect(streamPrivateTrack).not.toHaveBeenCalled();
  expect(streamPrivateArtwork).not.toHaveBeenCalled();
});

it("takes reports of our own pages, and answers the same to everybody", async () => {
  const answers = [await beacon.POST(report())];
  expect(recordPrivateBeacon).toHaveBeenCalledExactlyOnceWith({
    userId: "mara",
    body: { listenedMs: 1 },
  });
  answers.push(await beacon.POST(report(undefined, "https://elsewhere.example.com")));
  findPrivatePools.mockResolvedValue(null);
  answers.push(await beacon.POST(report()));
  expect(recordPrivateBeacon).toHaveBeenCalledOnce();
  for (const answer of answers) {
    expect(answer.status).toBe(204);
    expect(answer.headers.get("cache-control")).toBe("no-store");
  }
});

it("gives a chat to somebody with private pools, and one answer for what they cannot write from", async () => {
  const from = (placeId = PLACE) => chat.GET(get(), { params: Promise.resolve({ placeId }) });
  chatFromPrivateTrack.mockResolvedValue({ id: null, name: "Nova Lights" });
  expect(await (await from()).json()).toEqual({ id: null, name: "Nova Lights" });
  expect(chatFromPrivateTrack).toHaveBeenCalledExactlyOnceWith("mara", PLACE);
  chatFromPrivateTrack.mockResolvedValue(null);
  for (const answer of [await from(), await from("1 or 1=1")]) {
    expect([answer.status, await answer.text()]).toEqual([404, ""]);
  }
  findPrivatePools.mockResolvedValue(null);
  expect((await from()).status).toBe(401);
  // Not for the address that is none, and not without private pools.
  expect(chatFromPrivateTrack).toHaveBeenCalledTimes(2);
});
