import { describe, expect, it } from "vitest";
import { audioLimits } from "./audio";
import {
  canRetry,
  enqueue,
  nextUpload,
  sentPercent,
  uploadNews,
  uploadProblem,
  type Upload,
  type UploadFailure,
  type UploadPhase,
} from "./upload-queue";

function upload(id: number, phase: UploadPhase, error: UploadFailure | null = null): Upload {
  return {
    id,
    trackId: `track-${id}`,
    trackTitle: `Track ${id}`,
    phase,
    percent: 0,
    error,
    limitBytes: null,
  };
}

describe("uploadProblem", () => {
  const roomy = { usedBytes: 0, limitBytes: null, replacingBytes: 0 };
  const file = { name: "night.wav", type: "audio/wav", size: 1000 };

  it("accepts every kind of audio file by name or by type", () => {
    expect(uploadProblem(file, roomy)).toBeNull();
    expect(uploadProblem({ ...file, name: "NIGHT.MP3", type: "" }, roomy)).toBeNull();
    expect(uploadProblem({ ...file, name: "night", type: "audio/mpeg" }, roomy)).toBeNull();
    for (const name of ["night.flac", "night.aif", "night.AIFF", "night.aifc"]) {
      expect(uploadProblem({ ...file, name, type: "" }, roomy)).toBeNull();
    }
    for (const type of ["audio/flac", "audio/x-flac", "audio/aiff", "audio/x-aiff"]) {
      expect(uploadProblem({ ...file, name: "night", type }, roomy)).toBeNull();
    }
    expect(uploadProblem({ ...file, name: "night.m4a", type: "audio/mp4" }, roomy)).toBe(
      "not_audio",
    );
  });

  it("refuses a file over the size limit", () => {
    expect(uploadProblem({ ...file, size: audioLimits.maxBytes }, roomy)).toBeNull();
    expect(uploadProblem({ ...file, size: audioLimits.maxBytes + 1 }, roomy)).toBe("too_large");
  });

  it("counts the file being replaced as free room", () => {
    const tight = { usedBytes: 9500, limitBytes: 10_000, replacingBytes: 0 };
    expect(uploadProblem(file, tight)).toBe("storage_full");
    expect(uploadProblem(file, { ...tight, replacingBytes: 500 })).toBeNull();
  });
});

describe("the queue", () => {
  it("sends one file at a time, in the order they were added", () => {
    const first = enqueue([], { id: 1, trackId: "a", trackTitle: "A", limitBytes: null }) ?? [];
    const both = enqueue(first, { id: 2, trackId: "b", trackTitle: "B", limitBytes: null }) ?? [];
    expect(nextUpload(both)?.id).toBe(1);
    expect(nextUpload([upload(1, "sending"), upload(2, "waiting")])).toBeNull();
    expect(nextUpload([upload(1, "finishing"), upload(2, "waiting")])).toBeNull();
    expect(nextUpload([upload(1, "failed"), upload(2, "waiting")])?.id).toBe(2);
    expect(nextUpload([upload(1, "done")])).toBeNull();
  });

  it("keeps a track's running upload and replaces its finished one", () => {
    const again = { id: 9, trackId: "track-1", trackTitle: "Track 1", limitBytes: null };
    for (const phase of ["waiting", "sending", "finishing"] as const) {
      expect(enqueue([upload(1, phase)], again)).toBeNull();
    }
    for (const phase of ["done", "failed"] as const) {
      const uploads = enqueue([upload(1, phase), upload(2, "sending")], again);
      expect(uploads?.map(({ id }) => id)).toEqual([2, 9]);
    }
  });

  it("offers another try only when the same file may pass", () => {
    expect(canRetry(upload(1, "failed", "failed"))).toBe(true);
    expect(canRetry(upload(1, "failed", "storage_full"))).toBe(true);
    for (const error of ["not_audio", "too_large", "empty", "not_found"] as const) {
      expect(canRetry(upload(1, "failed", error))).toBe(false);
    }
    expect(canRetry(upload(1, "sending"))).toBe(false);
  });
});

describe("sentPercent", () => {
  it("says 100 only when everything is out", () => {
    expect(sentPercent(0, 0)).toBe(0);
    expect(sentPercent(1, 3)).toBe(33);
    expect(sentPercent(999, 1000)).toBe(99);
    expect(sentPercent(1000, 1000)).toBe(100);
  });
});

describe("uploadNews", () => {
  it("tells start, finish and failure, and no percent", () => {
    const sending = { ...upload(1, "sending"), percent: 10 };
    expect(uploadNews([upload(1, "waiting")], [sending])).toEqual([
      { kind: "started", upload: sending },
    ]);
    expect(uploadNews([sending], [{ ...sending, percent: 60 }])).toEqual([]);
    expect(uploadNews([sending], [upload(1, "finishing")])).toEqual([]);
    expect(uploadNews([upload(1, "finishing")], [upload(1, "done")])[0]?.kind).toBe("done");
    expect(uploadNews([sending], [upload(1, "failed", "failed")])[0]?.kind).toBe("failed");
    expect(uploadNews([sending], [])).toEqual([]);
  });
});
