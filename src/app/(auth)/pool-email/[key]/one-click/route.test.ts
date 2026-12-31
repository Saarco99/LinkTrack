import { beforeEach, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";

const { turnOffInboxEmail } = vi.hoisted(() => ({ turnOffInboxEmail: vi.fn() }));
let address = "192.0.2.1";
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": address }),
}));
vi.mock("@/server/services/pool-news", () => ({ turnOffInboxEmail }));

const { GET, POST } = await import("./route");
const { turnOffEmailAction } = await import("../actions");

const KEY = "7f1d1c4e-2f43-4a59-9d0a-0f4b8a2d6c11";
const request = (method: string) =>
  new Request("https://pool.example/pool-email/x/one-click", { method });
const context = (key: string) => ({ params: Promise.resolve({ key }) });

beforeEach(() => {
  vi.resetAllMocks();
  address = "192.0.2.1";
});

it("turns the email off on a POST, and answers the same to every key", async () => {
  for (const key of [KEY, "not-a-key"]) {
    const answer = await POST(request("POST"), context(key));
    expect([answer.status, await answer.text()]).toEqual([200, ""]);
    expect(await turnOffEmailAction(key)).toEqual({ status: "done" });
  }
  expect(turnOffInboxEmail.mock.calls).toEqual([[KEY], [KEY]]);
});

it("changes nothing on a GET, which link scanners send", async () => {
  const answer = await GET(request("GET"), context(KEY));
  expect([answer.status, answer.headers.get("location")]).toEqual([303, `/pool-email/${KEY}`]);
  expect(turnOffInboxEmail).not.toHaveBeenCalled();
});

it("says when it did not work, and keeps the key out of the log", async () => {
  const log = vi.spyOn(logger, "error").mockImplementation(() => undefined);
  turnOffInboxEmail.mockRejectedValue(new Error(`Failed query, params: ${KEY}`));
  expect((await POST(request("POST"), context(KEY))).status).toBe(500);
  expect(await turnOffEmailAction(KEY)).toEqual({ status: "error" });
  expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
});

it("stops an address that tries keys without end, and no other", async () => {
  address = "192.0.2.2";
  for (let time = 0; time < 20; time += 1) {
    expect((await POST(request("POST"), context(KEY))).status).toBe(200);
  }
  turnOffInboxEmail.mockClear();
  expect((await POST(request("POST"), context(KEY))).status).toBe(500);
  expect(await turnOffEmailAction(KEY)).toEqual({ status: "error" });
  expect(turnOffInboxEmail).not.toHaveBeenCalled();
  address = "192.0.2.3";
  expect((await POST(request("POST"), context(KEY))).status).toBe(200);
});
