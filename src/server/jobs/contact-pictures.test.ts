import { describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { runContactPictureSweep } from "./contact-pictures";

describe("runContactPictureSweep", () => {
  it("logs only when there was something to look up", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => {});
    await runContactPictureSweep({ fill: async () => ({ checked: 0, filled: 0 }), logger });
    expect(info).not.toHaveBeenCalled();
    await runContactPictureSweep({ fill: async () => ({ checked: 4, filled: 3 }), logger });
    expect(info).toHaveBeenCalledExactlyOnceWith("contact pictures looked up", {
      checked: 4,
      filled: 3,
    });
    info.mockRestore();
  });
});
