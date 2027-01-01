import { beforeEach, expect, it, vi } from "vitest";
import type { Env } from "@/lib/env";
import { findAccount } from "@/server/auth/session";
import { browserVisited, endBrowser } from "@/server/services/phone-devices";
import { DELETE, POST } from "./route";

vi.mock(import("@/lib/env"), async (importOriginal) => ({
  ...(await importOriginal()),
  env: () => ({ APP_URL: "https://linktrack.example.com" }) as Env,
}));
vi.mock("@/server/auth/session", () => ({ findAccount: vi.fn() }));
vi.mock("@/server/services/phone-devices", () => ({
  browserVisited: vi.fn(),
  endBrowser: vi.fn(),
}));

const endpoint = "https://web.push.apple.com/secret";
let caller = 0;
const ask = (body: unknown, headers: Record<string, string> = {}) => {
  const text = JSON.stringify(body);
  return new Request("https://linktrack.example.com/notifications/browser", {
    method: "POST",
    headers: {
      origin: "https://linktrack.example.com",
      "content-length": String(text.length),
      "x-forwarded-for": `203.0.113.${caller}`,
      ...headers,
    },
    body: text,
  });
};
beforeEach(() => {
  caller += 1;
  vi.mocked(findAccount).mockResolvedValue(null);
  vi.mocked(browserVisited).mockResolvedValue("kept");
});

it("looks up the browser for whoever is signed in, or nobody", async () => {
  expect(await (await POST(ask({ endpoint }))).json()).toEqual({
    visit: "kept",
    signedIn: false,
  });
  expect(browserVisited).toHaveBeenLastCalledWith(endpoint, null, undefined);
  vi.mocked(findAccount).mockResolvedValue({
    user: { id: "user-1" },
    sessionId: "session-1",
  } as Awaited<ReturnType<typeof findAccount>>);
  // At its longest, and with the address that takes its place.
  const renewed = { endpoint: "b".repeat(1900), p256dh: "p", auth: "a" };
  const answer = await POST(ask({ endpoint: "a".repeat(1900), renewed }));
  expect(await answer.json()).toEqual({ visit: "kept", signedIn: true });
  const who = { userId: "user-1", sessionId: "session-1" };
  expect(browserVisited).toHaveBeenLastCalledWith("a".repeat(1900), who, renewed);
});

it("ends a browser without a sign-in", async () => {
  expect((await DELETE(ask({ endpoint }))).status).toBe(204);
  expect(endBrowser).toHaveBeenCalledWith(endpoint);
});

it("refuses other sites, other bodies, and too many", async () => {
  vi.mocked(endBrowser).mockClear();
  expect((await DELETE(ask({ endpoint }, { origin: "https://evil.example.com" }))).status).toBe(
    400,
  );
  expect((await DELETE(ask({ endpoint: 7 }))).status).toBe(400);
  expect((await DELETE(ask({ endpoint: "a".repeat(1950) }))).status).toBe(400);
  expect((await POST(ask({ endpoint, renewed: { endpoint } }))).status).toBe(400);
  expect(endBrowser).not.toHaveBeenCalled();
  const statuses = [];
  for (let turn = 0; turn < 60; turn += 1) statuses.push((await DELETE(ask({ endpoint }))).status);
  expect(statuses.at(-1)).toBe(429);
});
