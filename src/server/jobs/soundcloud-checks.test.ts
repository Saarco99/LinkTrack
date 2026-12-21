import { describe, expect, it, vi } from "vitest";
import type { Logger } from "@/lib/logger";
import { runSoundCloudCheckSweep, SOUNDCLOUD_CHECKS_PER_SWEEP } from "./soundcloud-checks";

const logger = () => ({ info: vi.fn() }) as unknown as Logger & { info: ReturnType<typeof vi.fn> };

describe("runSoundCloudCheckSweep", () => {
  it("purges old results, then runs waiting checks one after another", async () => {
    const log = logger();
    const runNext = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce("done")
      .mockResolvedValueOnce(null);
    await runSoundCloudCheckSweep({ purge: async () => 2, runNext, logger: log });
    expect(runNext).toHaveBeenCalledTimes(2);
    expect(log.info).toHaveBeenCalledWith("soundcloud checks", { purged: 2, outcomes: ["done"] });
  });

  it("stops after a few checks and stays quiet with nothing to do", async () => {
    const log = logger();
    const runNext = vi.fn(async () => "done");
    await runSoundCloudCheckSweep({ purge: async () => 0, runNext, logger: log });
    expect(runNext).toHaveBeenCalledTimes(SOUNDCLOUD_CHECKS_PER_SWEEP);

    const quiet = logger();
    await runSoundCloudCheckSweep({
      purge: async () => 0,
      runNext: async () => null,
      logger: quiet,
    });
    expect(quiet.info).not.toHaveBeenCalled();
  });
});
