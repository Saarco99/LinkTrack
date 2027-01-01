import { expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { POOL_CHART_SCHEDULE, runPoolChart } from "./pool-chart";

it("tidies up and works the Top 10 and the totals of the feed out every hour", async () => {
  const tidy = vi.fn(async () => {});
  const workOut = vi.fn(async () => 3);
  const workOutFeed = vi.fn(async () => null);
  await expect(runPoolChart({ tidy, workOut, workOutFeed, logger })).resolves.toEqual({
    tracks: 3,
  });
  expect(tidy).toHaveBeenCalledOnce();
  expect(workOut).toHaveBeenCalledOnce();
  expect(workOutFeed).toHaveBeenCalledOnce();
  expect(POOL_CHART_SCHEDULE).toBe("0 * * * *");
});

it("works the totals of the feed out also when the Top 10 fails", async () => {
  const workOutFeed = vi.fn(async () => 4);
  const workOut = () => Promise.reject(new Error("no"));
  await expect(
    runPoolChart({ tidy: async () => {}, workOut, workOutFeed, logger }),
  ).rejects.toThrow("no");
  expect(workOutFeed).toHaveBeenCalledOnce();
});
