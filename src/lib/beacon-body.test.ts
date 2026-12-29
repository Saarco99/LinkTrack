import { expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://app.example.com" }) }));
const { readBeaconBody } = await import("./beacon-body");

const post = (body: string, headers: Record<string, string> = {}) =>
  readBeaconBody(
    new Request("https://app.example.com/pool/beacon", {
      method: "POST",
      body,
      headers: { "content-length": String(body.length), ...headers },
    }),
  );

it("reads what a page of ours sends", async () => {
  expect(await post('{"a":1}')).toEqual({ a: 1 });
  expect(await post('{"a":1}', { origin: "https://app.example.com" })).toEqual({ a: 1 });
});

it("ignores another site, no length, too much, and what is not JSON", async () => {
  expect(await post('{"a":1}', { origin: "https://example.net" })).toBeUndefined();
  expect(await post('{"a":1}', { "content-length": "" })).toBeUndefined();
  expect(await post(JSON.stringify("x".repeat(2048)))).toBeUndefined();
  // The length says little, the text is long.
  expect(await post(JSON.stringify("x".repeat(2048)), { "content-length": "9" })).toBeUndefined();
  expect(await post("{")).toBeUndefined();
});
