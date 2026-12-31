import { describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { prepareStreamCopies, runStreamCopySweep } from "./stream-copies";

describe("runStreamCopySweep", () => {
  it("logs only when there was something to do", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const make = async () => ({ made: 0, failed: 0 });
    const clips = async () => ({ made: 0, failed: 0, removed: 0 });
    const copies = async () => ({ made: 0, failed: 0, removed: 0 });
    const pack = async () => ({ packed: 0, kept: 0, removed: 0 });
    const nothing = { make, clips, copies, pack, logger };
    await runStreamCopySweep(nothing);
    expect(info).not.toHaveBeenCalled();
    await runStreamCopySweep({ ...nothing, make: async () => ({ made: 2, failed: 1 }) });
    expect(info).toHaveBeenCalledExactlyOnceWith("stream copies made", { made: 2, failed: 1 });
    info.mockClear();
    const packed = { packed: 1, kept: 0, removed: 2 };
    await runStreamCopySweep({ ...nothing, pack: async () => packed });
    expect(info).toHaveBeenCalledExactlyOnceWith("uploads kept as FLAC", packed);
    info.mockClear();
    const cut = { made: 0, failed: 0, removed: 1 };
    await runStreamCopySweep({ ...nothing, clips: async () => cut });
    expect(info).toHaveBeenCalledExactlyOnceWith("shorts of pool tracks tended", cut);
    info.mockClear();
    const copied = { made: 1, failed: 0, removed: 0 };
    await runStreamCopySweep({ ...nothing, copies: async () => copied });
    expect(info).toHaveBeenCalledExactlyOnceWith("copies of pool tracks tended", copied);
  });
});

describe("prepareStreamCopies", () => {
  it("gives failed files one more try and clears half-made copies at worker start", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    const clearFailures = vi.fn(async () => 2);
    const removeLeftovers = vi.fn(async () => 1);
    await prepareStreamCopies({ clearFailures, removeLeftovers, logger });
    expect(clearFailures).toHaveBeenCalledOnce();
    expect(removeLeftovers).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledExactlyOnceWith("stream copies to try again", {
      retried: 2,
      leftovers: 1,
    });
  });
});
