import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createTranslator } from "use-intl/core";
import { beforeEach, expect, it, vi } from "vitest";
import messages from "@/i18n/messages/en.json";
import type { PrivatePoolTrack } from "@/server/services/private-pool-tracks";
import type { PoolRow } from "./track-list";

const { poolOf, privatePoolTracks, session, shown } = vi.hoisted(() => ({
  poolOf: vi.fn(),
  privatePoolTracks: vi.fn(),
  session: { membership: null as { workspaceId: string } | null },
  shown: { rows: [] as unknown[] },
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: "pool.private") =>
    createTranslator({ locale: "en", messages, namespace }),
}));
vi.mock("@/server/auth/session", () => ({
  requirePrivatePools: async () => ({
    user: { id: "nova" },
    profile: { publicName: "Nova" },
    membership: session.membership,
  }),
}));
vi.mock("@/server/crypto/listening", () => ({ signListenSession: () => "signed" }));
vi.mock("@/server/services/private-pool-tracks", () => ({ privatePoolTracks }));
vi.mock("@/components/list-pager", () => ({ ListPager: () => null }));
vi.mock("../pool-head", () => ({ PoolHead: () => null }));
vi.mock("../pool-of", () => ({ poolOf }));
vi.mock("../../own-list", () => ({
  OwnList: ({ children }: { children: ReactNode }) => createElement("section", null, children),
}));
vi.mock("./track-list", () => ({
  TrackList: ({ rows }: { rows: PoolRow[] }) => {
    shown.rows = rows;
    return null;
  },
}));

const { default: PrivatePoolPage } = await import("./page");

const TRACK = "0c7c2d5e-94ab-4f6c-8a55-3f2f0d9b7e21";
const yours: PrivatePoolTrack = {
  placeId: "place-1",
  trackId: TRACK,
  title: "Night Drive",
  version: "Dub",
  artist: "Nova Lights",
  bpm: 124,
  musicalKey: "Am",
  genre: null,
  durationMs: 200_000,
  hasArtwork: true,
  sound: "upload-0a1b2c3d",
  peaks: null,
  isYours: true,
  isNew: false,
  takesMessages: false,
  download: null,
  likedByYou: false,
  likedBy: [],
  listeners: 3,
};
const theirs: PrivatePoolTrack = {
  ...yours,
  placeId: "place-2",
  trackId: null,
  isYours: false,
  listeners: null,
};
const has = (...tracks: PrivatePoolTrack[]) =>
  privatePoolTracks.mockResolvedValue({ tracks, window: { total: tracks.length, page: 1 } });

async function open(query: Record<string, string> = {}): Promise<string> {
  const page = await PrivatePoolPage({
    params: Promise.resolve({ poolId: "pool-1" }),
    searchParams: Promise.resolve(query),
  });
  return new Response(await renderToReadableStream(page)).text();
}

beforeEach(() => {
  session.membership = { workspaceId: "ws-1" };
  poolOf.mockResolvedValue({ id: "pool-1", role: "member", adders: "everybody" });
  has(yours, theirs);
});

it("reads no track for somebody who is not in the pool", async () => {
  poolOf.mockRejectedValue(new Error("not found"));
  await expect(open()).rejects.toThrow("not found");
  expect(privatePoolTracks).not.toHaveBeenCalled();
});

it("gives the page of a track, its number and taking it out to its artist alone", async () => {
  await open();
  expect(shown.rows).toMatchObject([
    { name: "Night Drive (Dub)", own: { id: TRACK, listeners: 3 }, canTakeOut: true },
    { own: null, canTakeOut: false },
  ]);
  poolOf.mockResolvedValue({ id: "pool-1", role: "manager", adders: "everybody" });
  await open();
  expect(shown.rows).toMatchObject([{ canTakeOut: true }, { own: null, canTakeOut: true }]);
});

it("says that a track is in only while it is", async () => {
  const told = "It is in. Everybody in this pool can hear it now.";
  expect(await open({ added: TRACK })).toContain(told);
  has(theirs);
  expect(await open({ added: TRACK })).not.toContain(told);
  expect(await open({ added: "1" })).not.toContain(told);
});

it("leads only an artist who may add a track to the form", async () => {
  const link = "/pool/private/pool-1/add";
  expect(await open()).toContain(link);
  poolOf.mockResolvedValue({ id: "pool-1", role: "member", adders: "managers" });
  expect(await open()).not.toContain(link);
  poolOf.mockResolvedValue({ id: "pool-1", role: "member", adders: "everybody" });
  session.membership = null;
  expect(await open()).not.toContain(link);
});

it("has a button under the words on it, for somebody who says them to their phone", () => {
  const { like, likeLabel, write, writeLabel, takeOut, takeOutLabel } = messages.pool.private.track;
  expect(likeLabel).toContain(like);
  expect(writeLabel).toContain(write);
  expect(takeOutLabel).toContain(takeOut);
});
