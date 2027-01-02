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
const error = vi.fn();
const log = { ...logger, info, error };

beforeEach(() => {
  steps.length = 0;
  info.mockReset();
  error.mockReset();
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

it("writes emails also while the track pool is off: messages come from private pools, too", async () => {
  const deps = { tidy: step("tidy", 0), make: step("make", null), email: step("email", 1) };
  await expect(runPoolNews({ ...deps, logger: log })).resolves.toEqual({
    oldChats: 0,
    notifications: null,
    emails: 1,
  });
  expect(steps).toEqual(["tidy", "make", "email"]);
});

it("still writes the emails when no notifications could be made, and then fails", async () => {
  const broken = new TypeError("Failed query: insert … params: a name");
  const make = vi.fn(async () => Promise.reject(broken));
  const deps = { tidy: step("tidy", 0), make, email: step("email", 3) };
  await expect(runPoolNews({ ...deps, logger: log })).rejects.toBe(broken);
  expect(steps).toEqual(["tidy", "email"]);
  expect(error.mock.calls).toEqual([["pool notifications failed", { error: "TypeError" }]]);
  expect(info).toHaveBeenCalledWith(
    "pool inboxes looked after",
    expect.objectContaining({ emails: 3 }),
  );
});
