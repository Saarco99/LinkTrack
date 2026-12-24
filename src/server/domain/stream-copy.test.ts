import { describe, expect, it } from "vitest";
import { playbackOf, streamSources, trackAudioSrc, withStreamCopy } from "./stream-copy";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const original = {
  storageKey: `${WORKSPACE}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.wav`,
  contentType: "audio/wav",
};
const copyKey = `${WORKSPACE}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp3`;

describe("stream copy", () => {
  it("streams the copy first and keeps the original to fall back on", () => {
    expect(streamSources({ ...original, streamKey: copyKey }, true)).toEqual([
      { storageKey: copyKey, contentType: "audio/mpeg" },
      original,
    ]);
  });

  it("streams the original while there is no copy", () => {
    expect(streamSources({ ...original, streamKey: null }, true)).toEqual([original]);
  });

  // A player that started on the WAV asks for ranges of the WAV; a copy that
  // appears meanwhile must not answer them.
  it("streams the original to a player whose page was made before the copy", () => {
    expect(streamSources({ ...original, streamKey: copyKey }, false)).toEqual([original]);
  });

  // Many browsers cannot play AIFF, so a page never offers it; and an address
  // made up by hand must not hand out more than a page would.
  it("never streams an AIFF, only its copy", () => {
    const aiff = { ...original, contentType: "audio/aiff" };
    const copy = { storageKey: copyKey, contentType: "audio/mpeg" };
    for (const wanted of [true, false]) {
      expect(streamSources({ ...aiff, streamKey: copyKey }, wanted)).toEqual([copy]);
      expect(streamSources({ ...aiff, streamKey: null }, wanted)).toEqual([]);
    }
  });

  it("streams a FLAC like a WAV, copy or not", () => {
    const flac = { ...original, contentType: "audio/flac" };
    expect(streamSources({ ...flac, streamKey: null }, true)).toEqual([flac]);
    expect(streamSources({ ...flac, streamKey: copyKey }, true)).toHaveLength(2);
  });

  it.each<[string, string, number | null, boolean, string]>([
    ["a WAV without a copy", "audio/wav", null, false, "ready"],
    ["a FLAC whose copy failed", "audio/flac", null, true, "ready"],
    ["an MP3", "audio/mpeg", null, false, "ready"],
    ["an AIFF with its copy", "audio/aiff", 1000, false, "ready"],
    ["an AIFF waiting for its copy", "audio/aiff", null, false, "preparing"],
    ["an AIFF whose copy failed", "audio/aiff", null, true, "failed"],
  ])("says whether people can play %s", (_, contentType, size, streamFailed, state) => {
    expect(playbackOf({ contentType, streamSizeBytes: size, streamFailed })).toBe(state);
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
});
