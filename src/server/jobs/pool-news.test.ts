import { beforeEach, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { POOL_NEWS_SCHEDULE, runPoolNews } from "./pool-news";

const steps: string[] = [];
const step = <Result>(name: string, result: Result) =>
  vi.fn(async () => {
    steps.push(name);
    return result;
  });
const info = vi.fn();
const log = { ...logger, info };

beforeEach(() => {
  steps.length = 0;
  info.mockReset();
});

it("deletes what is old, makes what is new, and only then writes emails that count it", async () => {
  const deps = { tidy: step("tidy", 2), make: step("make", 5), email: step("email", 1) };
  const result = { oldChats: 2, notifications: 5, emails: 1 };
  await expect(runPoolNews({ ...deps, logger: log })).resolves.toEqual(result);
  expect(steps).toEqual(["tidy", "make", "email"]);
  // Numbers, and nothing about anybody.
  expect(info.mock.calls).toEqual([["pool inboxes looked after", result]]);
  // Not together with the Top 10, which it reads.
  expect(POOL_NEWS_SCHEDULE).toBe("10 * * * *");
});

it("only deletes while the pool is off", async () => {
  const deps = { tidy: step("tidy", 0), make: step("make", null), email: step("email", 0) };
  await expect(runPoolNews({ ...deps, logger: log })).resolves.toMatchObject({
    notifications: null,
  });
  expect(steps).toEqual(["tidy", "make"]);
});
