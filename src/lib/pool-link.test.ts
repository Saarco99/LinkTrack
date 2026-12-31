import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { poolLinkResponse } from "./pool-link";

const TRACK = "0b9f7a52-8a4e-4f0e-9a5d-3f1c2f1d7a10";
const ask = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost:3000${path}`, { headers });
const kept = { cookie: `linktrack-pool-track=${TRACK}` };
const goesTo = (response: Response | null) =>
  response?.headers.get("location")?.replace("http://localhost:3000", "") ?? null;

describe("somebody without a session", () => {
  it("joins first, and the browser keeps the track", () => {
    const response = poolLinkResponse(ask(`/pool?track=${TRACK}`), false);
    expect(goesTo(response)).toBe("/sign-up/listener?shared=1");
    const cookie = response?.headers.get("set-cookie");
    expect(cookie).toContain(`linktrack-pool-track=${TRACK}; Path=/pool;`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).not.toContain("Secure");
  });

  it("gets a cookie for encrypted connections only, where there is one", () => {
    const https = ask(`/pool?track=${TRACK}`, { "x-forwarded-proto": "https" });
    expect(poolLinkResponse(https, false)?.headers.get("set-cookie")).toContain("Secure");
  });

  it.each(["/pool", "/pool?track=", "/pool?track=//example.com"])("signs in for %s", (path) => {
    expect(poolLinkResponse(ask(path), false)).toBeNull();
  });
});

describe("somebody with a session", () => {
  it("lands on the track once, and the browser forgets it", () => {
    const response = poolLinkResponse(ask("/pool", kept), true);
    expect(goesTo(response)).toBe(`/pool?track=${TRACK}`);
    expect(response?.headers.get("set-cookie")).toMatch(/^linktrack-pool-track=; Path=\/pool;/);
    expect(poolLinkResponse(ask("/pool"), true)).toBeNull();
  });

  it("gets the track they ask for now, not an older one", () => {
    const response = poolLinkResponse(ask(`/pool?track=${TRACK}`, kept), true);
    expect(goesTo(response)).toBeNull();
    expect(response?.headers.get("set-cookie")).toMatch(/^linktrack-pool-track=;/);
  });

  it("goes nowhere with a cookie that is not an id", () => {
    const odd = ask("/pool", { cookie: "linktrack-pool-track=//example.com" });
    expect(goesTo(poolLinkResponse(odd, true))).toBeNull();
  });

  it("keeps the track while the browser only fetches the page ahead", () => {
    const ahead = ask("/pool", { ...kept, "next-router-prefetch": "1" });
    expect(poolLinkResponse(ahead, true)).toBeNull();
  });
});
