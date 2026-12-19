import { describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { prepareStreamCopies, runStreamCopySweep } from "./stream-copies";

describe("runStreamCopySweep", () => {
  it("logs only when there was something to do", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    await runStreamCopySweep({ make: async () => ({ made: 0, failed: 0 }), logger });
    expect(info).not.toHaveBeenCalled();
    await runStreamCopySweep({ make: async () => ({ made: 2, failed: 1 }), logger });
    expect(info).toHaveBeenCalledExactlyOnceWith("stream copies made", { made: 2, failed: 1 });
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
