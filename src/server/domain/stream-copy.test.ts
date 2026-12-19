import { describe, expect, it } from "vitest";
import { needsStreamCopy, streamSources, trackAudioSrc, withStreamCopy } from "./stream-copy";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const original = {
  storageKey: `${WORKSPACE}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.wav`,
  contentType: "audio/wav",
};
const copyKey = `${WORKSPACE}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp3`;

describe("stream copy", () => {
  it("is made for a WAV only: an MP3 upload streams as it is", () => {
    expect(needsStreamCopy("audio/wav")).toBe(true);
    expect(needsStreamCopy("audio/mpeg")).toBe(false);
  });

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
