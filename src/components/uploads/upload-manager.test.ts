import { describe, expect, it, vi } from "vitest";
import type { Waveform } from "@/server/domain/audio";
import { createUploadManager, type SendResult, type UploadPorts } from "./upload-manager";

const waveform: Waveform = { peaks: [1], durationMs: 1000 };
const file = (name = "night.wav") => new File(["RIFF"], name);
const target = (trackId: string) => ({ trackId, trackTitle: `Track ${trackId}`, limitBytes: null });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A server the test answers for, one request at a time. */
function setup(waveformOf: UploadPorts["waveformOf"] = async () => waveform) {
  const requests: {
    trackId: string;
    signal: AbortSignal;
    percent: (percent: number) => void;
    answer: (result: SendResult) => void;
  }[] = [];
  const saveWaveform = vi.fn(async () => undefined);
  const manager = createUploadManager({
    send: (trackId, _file, { onPercent, signal }) =>
      new Promise((resolve) => {
        requests.push({ trackId, signal, percent: onPercent, answer: resolve });
      }),
    waveformOf,
    saveWaveform,
  });
  const request = (index: number) => {
    const found = requests[index];
    if (!found) throw new Error(`no request ${index}`);
    return found;
  };
  const phases = () => manager.getUploads().map(({ trackId, phase }) => [trackId, phase]);
  return { manager, requests, request, saveWaveform, phases };
}

describe("createUploadManager", () => {
  it("sends, reports progress, saves the waveform and is done", async () => {
    const { manager, request, saveWaveform, phases } = setup();
    const changed = vi.fn();
    manager.subscribe(changed);
    manager.add(target("a"), file());
    expect(phases()).toEqual([["a", "sending"]]);
    expect(manager.isBusy()).toBe(true);
    request(0).percent(40);
    expect(manager.getUploads()[0]?.percent).toBe(40);
    request(0).percent(100);
    expect(phases()).toEqual([["a", "finishing"]]);
    request(0).answer({ ok: true, audioId: "audio-a" });
    await settle();
    expect(saveWaveform).toHaveBeenCalledExactlyOnceWith("a", "audio-a", waveform);
    expect(phases()).toEqual([["a", "done"]]);
    expect(manager.isBusy()).toBe(false);
    expect(changed).toHaveBeenCalled();
  });

  it("starts the next file when one ends, also after a failure", async () => {
    const { manager, requests, request, phases } = setup();
    manager.add(target("a"), file());
    manager.add(target("b"), file());
    expect(requests).toHaveLength(1);
    request(0).answer({ ok: false, error: "failed" });
    await settle();
    expect(phases()).toEqual([
      ["a", "failed"],
      ["b", "sending"],
    ]);
  });

  it("retries the same file from the start", async () => {
    const { manager, requests, request, phases } = setup();
    manager.add(target("a"), file());
    request(0).percent(70);
    request(0).answer({ ok: false, error: "failed" });
    await settle();
    manager.retry(manager.getUploads()[0]?.id ?? -1);
    expect(requests).toHaveLength(2);
    expect(manager.getUploads()).toMatchObject([{ phase: "sending", percent: 0, error: null }]);
    request(1).answer({ ok: true, audioId: "audio-a" });
    await settle();
    expect(phases()).toEqual([["a", "done"]]);
  });

  it("cancels: the request stops, nothing is saved, and the next file starts", async () => {
    const { manager, request, saveWaveform, phases } = setup();
    manager.add(target("a"), file());
    manager.add(target("b"), file());
    manager.remove(manager.getUploads()[0]?.id ?? -1);
    expect(request(0).signal.aborted).toBe(true);
    expect(phases()).toEqual([["b", "sending"]]);
    // A late answer to the cancelled request changes nothing.
    request(0).percent(90);
    request(0).answer({ ok: true, audioId: "audio-a" });
    await settle();
    expect(saveWaveform).not.toHaveBeenCalled();
    expect(phases()).toEqual([["b", "sending"]]);
    expect(request(1).trackId).toBe("b");
  });

  it("ignores a second file for a track that is still uploading", () => {
    const { manager, requests, phases } = setup();
    manager.add(target("a"), file());
    manager.add(target("a"), file("other.wav"));
    expect(requests).toHaveLength(1);
    expect(phases()).toEqual([["a", "sending"]]);
  });

  it("is done without a waveform when the browser cannot draw one", async () => {
    const { manager, request, saveWaveform, phases } = setup(async () => {
      throw new Error("cannot decode");
    });
    manager.add(target("a"), file());
    request(0).answer({ ok: true, audioId: "audio-a" });
    await settle();
    expect(saveWaveform).not.toHaveBeenCalled();
    expect(phases()).toEqual([["a", "done"]]);
  });

  it("stops everything on sign-out, and when another account takes over", () => {
    const { manager, request } = setup();
    manager.claim("robin");
    manager.add(target("a"), file());
    manager.add(target("b"), file());
    manager.claim("robin");
    expect(manager.getUploads()).toHaveLength(2);
    manager.claim("sasha");
    expect(request(0).signal.aborted).toBe(true);
    expect(manager.getUploads()).toEqual([]);
    manager.add(target("c"), file());
    manager.stopAll();
    expect(request(1).signal.aborted).toBe(true);
    expect(manager.isBusy()).toBe(false);
  });
});
