import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { joinLinkResponse } from "./join-link";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";
const ask = (path: string, headers: Record<string, string> = {}, method = "GET") =>
  new NextRequest(`http://localhost:3000${path}`, { headers, method });
const kept = (value: string) => ({ cookie: `linktrack-invitation=${value}` });
const goesTo = (response: Response | null) =>
  response?.headers.get("location")?.replace("http://localhost:3000", "") ?? null;

describe("somebody who signed in to join a private pool", () => {
  it.each(["/dashboard", "/pool"])("goes from %s back to the invitation, once", (path) => {
    const response = joinLinkResponse(ask(path, kept(TOKEN)));
    expect(goesTo(response)).toBe(`/join/${TOKEN}`);
    expect(response?.headers.get("set-cookie")).toMatch(/^linktrack-invitation=; Path=\/;/);
    expect(joinLinkResponse(ask(path))).toBeNull();
  });

  it.each(["//example.com", "../admin", `${TOKEN}x`, ""])(
    "goes nowhere with the cookie %j, and the browser forgets it",
    (value) => {
      const response = joinLinkResponse(ask("/pool", kept(encodeURIComponent(value))));
      expect(goesTo(response)).toBeNull();
      expect(response?.headers.get("set-cookie")).toMatch(/^linktrack-invitation=;/);
    },
  );

  it("keeps it while the browser only fetches ahead, and when a form is sent", () => {
    expect(
      joinLinkResponse(ask("/pool", { ...kept(TOKEN), "next-router-prefetch": "1" })),
    ).toBeNull();
    expect(joinLinkResponse(ask("/pool", kept(TOKEN), "POST"))).toBeNull();
  });
});
