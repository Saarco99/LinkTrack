import { expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import { PHONE_NEWS_SCHEDULE, runPhoneNews } from "./phone-news";

const info = vi.fn();
const error = vi.fn();
const log = { ...logger, info, error };

it("logs numbers, and nothing when nobody was told anything", async () => {
  expect(PHONE_NEWS_SCHEDULE).toBe("* * * * *");
  await runPhoneNews({ send: async () => ({ people: 0, sent: 0 }), logger: log });
  expect(info).not.toHaveBeenCalled();
  await runPhoneNews({ send: async () => ({ people: 2, sent: 3 }), logger: log });
  expect(info.mock.calls).toEqual([["phone notifications sent", { people: 2, sent: 3 }]]);
});

it("fails without the words of the error, which can name an address", async () => {
  const send = async () =>
    Promise.reject(new TypeError("Failed query … params: https://web.push.apple.com/secret"));
  await expect(runPhoneNews({ send, logger: log })).rejects.toThrow(
    "phone notifications failed (TypeError)",
  );
  expect(error.mock.calls).toEqual([["phone notifications failed", { error: "TypeError" }]]);
});
