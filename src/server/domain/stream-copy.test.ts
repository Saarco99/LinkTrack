import { describe, expect, it } from "vitest";
import {
  listenerFile,
  listenerPlaybackOf,
  mayKeepStreamLink,
  playbackOf,
  sameUpload,
  streamSources,
  trackAudioSrc,
  wantsStreamLink,
  withStreamCopy,
  withStreamLink,
} from "./stream-copy";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const original = {
  storageKey: `${WORKSPACE}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.wav`,
  contentType: "audio/wav",
};
/** Nothing kept as FLAC yet. */
const asUploaded = { packedKey: null, originalRemoved: false };
const packedKey = original.storageKey.replace(".wav", ".flac");
const copyKey = `${WORKSPACE}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp3`;

describe("stream copy", () => {
  it("gives the artist the copy first and keeps the original to fall back on", () => {
    expect(streamSources({ ...original, ...asUploaded, streamKey: copyKey }, true)).toEqual([
      { storageKey: copyKey, contentType: "audio/mpeg" },
      original,
    ]);
  });

  it("streams the original while there is no copy", () => {
    expect(streamSources({ ...original, ...asUploaded, streamKey: null }, true)).toEqual([
      original,
    ]);
  });

  // A player that started on the WAV asks for ranges of the WAV; a copy that
  // appears meanwhile must not answer them.
  it("streams the original to a player whose page was made before the copy", () => {
    expect(streamSources({ ...original, ...asUploaded, streamKey: copyKey }, false)).toEqual([
      original,
    ]);
  });

  // Many browsers cannot play AIFF, so a page never offers it; and an address
  // made up by hand must not hand out more than a page would.
  it("never streams an AIFF, only its copy", () => {
    const aiff = { ...original, contentType: "audio/aiff" };
    const copy = { storageKey: copyKey, contentType: "audio/mpeg" };
    for (const wanted of [true, false]) {
      expect(streamSources({ ...aiff, ...asUploaded, streamKey: copyKey }, wanted)).toEqual([copy]);
      expect(streamSources({ ...aiff, ...asUploaded, streamKey: null }, wanted)).toEqual([]);
    }
  });

  it("streams a FLAC like a WAV, copy or not", () => {
    const flac = { ...original, contentType: "audio/flac" };
    expect(streamSources({ ...flac, ...asUploaded, streamKey: null }, true)).toEqual([flac]);
    expect(streamSources({ ...flac, ...asUploaded, streamKey: copyKey }, true)).toHaveLength(2);
  });

  it("has the FLAC an upload is kept as stand in for it once it is gone", () => {
    const kept = { ...original, streamKey: copyKey, packedKey };
    const copy = { storageKey: copyKey, contentType: "audio/mpeg" };
    const packed = { storageKey: packedKey, contentType: "audio/flac" };
    // A player that started on the upload goes on with the upload.
    expect(streamSources({ ...kept, originalRemoved: false }, false)).toEqual([original]);
    expect(streamSources({ ...kept, originalRemoved: true }, false)).toEqual([packed]);
    expect(streamSources({ ...kept, originalRemoved: true }, true)).toEqual([copy, packed]);
    const aiff = { ...kept, contentType: "audio/aiff", originalRemoved: true };
    expect(streamSources(aiff, true)).toEqual([copy, packed]);
  });

  it.each<[string, string, number | null, boolean, string]>([
    ["a WAV without a copy", "audio/wav", null, false, "ready"],
    ["a FLAC whose copy failed", "audio/flac", null, true, "ready"],
    ["an MP3", "audio/mpeg", null, false, "ready"],
    ["an AIFF with its copy", "audio/aiff", 1000, false, "ready"],
    ["an AIFF waiting for its copy", "audio/aiff", null, false, "preparing"],
    ["an AIFF whose copy failed", "audio/aiff", null, true, "failed"],
  ])("says whether the artist can play %s", (_, contentType, size, streamFailed, state) => {
    expect(playbackOf({ contentType, streamSizeBytes: size, streamFailed })).toBe(state);
  });

  it("gives listeners the MP3 copy or nothing, unless the upload is an MP3", () => {
    const copy = { storageKey: copyKey, contentType: "audio/mpeg" };
    for (const contentType of ["audio/wav", "audio/flac", "audio/aiff"]) {
      expect(listenerFile({ ...original, contentType, streamKey: copyKey })).toEqual(copy);
      expect(listenerFile({ ...original, contentType, streamKey: null })).toBeNull();
    }
    const mp3 = { storageKey: copyKey, contentType: "audio/mpeg" };
    expect(listenerFile({ ...mp3, streamKey: null })).toEqual(mp3);
  });

  it.each<[string, string, number | null, boolean, string]>([
    ["a WAV waiting for its copy", "audio/wav", null, false, "preparing"],
    ["a WAV with its copy", "audio/wav", 1000, false, "ready"],
    ["a FLAC whose copy failed", "audio/flac", null, true, "failed"],
    ["an AIFF whose copy failed", "audio/aiff", null, true, "failed"],
    ["an MP3", "audio/mpeg", null, false, "ready"],
  ])("says whether listeners can play %s", (_, contentType, size, streamFailed, state) => {
    expect(listenerPlaybackOf({ contentType, streamSizeBytes: size, streamFailed })).toBe(state);
  });

  it("asks for the copy in the address only when there is one", () => {
    expect(withStreamCopy("/l/abc/audio", true)).toBe("/l/abc/audio?copy=1");
    expect(withStreamCopy("/l/abc/audio?s=x.y", true)).toBe("/l/abc/audio?s=x.y&copy=1");
    expect(withStreamCopy("/l/abc/audio", false)).toBe("/l/abc/audio");
    const audio = { id: "a1", streamSizeBytes: 1000 };
    expect(trackAudioSrc("t1", audio)).toBe("/api/tracks/t1/audio?v=a1&copy=1");
    expect(trackAudioSrc("t1", { ...audio, streamSizeBytes: null })).toBe(
      "/api/tracks/t1/audio?v=a1",
    );
  });

  it("knows a page that opened on the Dropbox link, for a day after the MP3 came", () => {
    const src = withStreamLink("/l/abc/audio?s=x.y");
    expect(src).toBe("/l/abc/audio?s=x.y&link=1");
    expect(wantsStreamLink(new URL(src, "http://localhost").searchParams)).toBe(true);
    expect(wantsStreamLink(new URLSearchParams("copy=1"))).toBe(false);
    const since = new Date("2026-12-31T10:00:00Z");
    expect(mayKeepStreamLink(since, new Date("2027-01-01T09:59:59Z"))).toBe(true);
    expect(mayKeepStreamLink(since, new Date("2027-01-01T10:00:00Z"))).toBe(false);
  });

  it("knows the same upload with and without its copy, and a new file", () => {
    const address = (id: string, streamSizeBytes: number | null) =>
      trackAudioSrc("t1", { id, streamSizeBytes });
    expect(sameUpload(address("a1", null), address("a1", 1000))).toBe(true);
    expect(sameUpload(address("a1", 1000), address("a2", 1000))).toBe(false);
  });
});
