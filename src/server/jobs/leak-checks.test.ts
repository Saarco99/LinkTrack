import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { MAX_WAIT_MS } from "@/server/domain/leaks/checks";
import { runLeakCheck, runLeakSweep, type LeakCheckJobDeps } from "./leak-checks";

const now = new Date("2026-12-23T12:00:00.000Z");
const workspaceId = "6a1b8a0e-6d0a-4b5e-9a8e-0c1f2d3e4f50";
const id = "7b2c9b1f-7e1b-4c6f-8b9f-1d2e3f4a5b60";

function deps(overrides: Partial<LeakCheckJobDeps> = {}): LeakCheckJobDeps {
  return {
    check: vi.fn(async () => ({ state: "done" as const, matches: [] })),
    discard: vi.fn(async () => {}),
    now: () => now,
    logger: createLogger({ level: "debug", write: vi.fn() }),
    ...overrides,
  };
}

const job = (data: unknown, startAfter = new Date(now.getTime() - 1000)) => ({
  id,
  data,
  startAfter,
  signal: new AbortController().signal,
});

describe("runLeakCheck", () => {
  it("checks the file of this job for this workspace", async () => {
    const d = deps();
    const data = { workspaceId, fileName: "found-online.wav", uploaded: true };
    await expect(runLeakCheck(job(data), d)).resolves.toEqual({ state: "done", matches: [] });
    expect(d.check).toHaveBeenCalledExactlyOnceWith(workspaceId, id, expect.any(AbortSignal));
  });

  it("does not search for a check the artist was told is busy, and deletes its file", async () => {
    const d = deps();
    const late = job(
      { workspaceId, fileName: null, uploaded: true },
      new Date(now.getTime() - MAX_WAIT_MS - 1),
    );
    await expect(runLeakCheck(late, d)).resolves.toEqual({ state: "failed", error: "busy" });
    expect(d.check).not.toHaveBeenCalled();
    expect(d.discard).toHaveBeenCalledExactlyOnceWith(id);
  });

  it("does not search a file that never finished arriving, and deletes it", async () => {
    const d = deps();
    const cut = job({ workspaceId, fileName: "found-online.wav", uploaded: false });
    await expect(runLeakCheck(cut, d)).resolves.toEqual({
      state: "failed",
      error: "interrupted",
    });
    expect(d.check).not.toHaveBeenCalled();
    expect(d.discard).toHaveBeenCalledExactlyOnceWith(id);
  });

  it("refuses job data that is not a workspace and a file name, and deletes the file", async () => {
    const d = deps();
    await expect(runLeakCheck(job({ workspaceId: "x", fileName: 3 }), d)).resolves.toEqual({
      state: "failed",
      error: "failed",
    });
    expect(d.check).not.toHaveBeenCalled();
    expect(d.discard).toHaveBeenCalledExactlyOnceWith(id);
  });
});

describe("runLeakSweep", () => {
  it("deletes old results and leftover files, and logs only work", async () => {
    const write = vi.fn();
    const logger = createLogger({ level: "info", write });
    await runLeakSweep({
      purge: async () => 0,
      removeFiles: async () => 0,
      logger,
      now: () => now,
    });
    expect(write).not.toHaveBeenCalled();
    await runLeakSweep({
      purge: async () => 2,
      removeFiles: async () => 1,
      logger,
      now: () => now,
    });
    expect(write).toHaveBeenCalledOnce();
    expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toMatchObject({
      msg: "leak checks cleaned up",
      results: 2,
      files: 1,
    });
  });
});
