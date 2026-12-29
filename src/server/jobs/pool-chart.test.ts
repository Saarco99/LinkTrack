import { expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { POOL_CHART_SCHEDULE, runPoolChart } from "./pool-chart";

it("tidies up and works the Top 10 out every hour", async () => {
  const tidy = vi.fn(async () => {});
  const workOut = vi.fn(async () => 3);
  await expect(runPoolChart({ tidy, workOut, logger })).resolves.toEqual({ tracks: 3 });
  expect(tidy).toHaveBeenCalledOnce();
  expect(workOut).toHaveBeenCalledOnce();
  expect(POOL_CHART_SCHEDULE).toBe("0 * * * *");
});
