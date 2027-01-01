import { describe, expect, it } from "vitest";
import { artistPageCsp, artistPageRoute, artistPageRouteKind } from "./artist-page-security";

describe("artistPageRoute", () => {
  it.each([
    ["/@nova", "/artist-page/nova"],
    ["/%40nova", "/artist-page/nova"],
    ["/@nova/picture/1", "/artist-page/nova/picture/1"],
    ["/@nova/card", "/artist-page/nova/card"],
    ["/@nova/report", "/artist-page/nova/report"],
    ["/@nova/visit", "/artist-page/nova/visit"],
    ["/@nova/sound/1", "/artist-page/nova/sound/1"],
    ["/@nova/heard/1", "/artist-page/nova/heard/1"],
  ])("leads %s to %s", (path, route) => {
    expect(artistPageRoute(path)).toBe(route);
  });
  it.each([
    "/@..",
    "/@../dashboard",
    "/@%2e%2e/dashboard",
    "/%40../api/health",
    "/@nova/../dashboard",
    "/@nova/picture/../../dashboard",
    "/@nova/picture/%2e%2e",
    "/@nova%2f..%2fdashboard",
    "/@nova\\..\\dashboard",
    "/@/dashboard",
    "/@nova/settings",
    "/@nova/picture/1/more",
    "/@nova/picture",
    "/@nova/card/1",
    "/@nova/sound",
    "/@nova/sound/1/2",
    "/@nova/report/../../dashboard",
    "/@nova/Booking/1",
  ])("finds nobody at %s", (path) => {
    expect(artistPageRoute(path)).toBe("/artist-page/-");
  });
  it.each(["/", "/@", "/nova", "/l/@nova", "/artist-page/nova"])("leaves %s alone", (path) => {
    expect(artistPageRoute(path)).toBeNull();
  });
});

describe("artistPageRouteKind", () => {
  it.each([
    ["GET", "/@nova", "page"],
    ["HEAD", "/@nova", "page"],
    ["GET", "/@nova/picture/1", "media"],
    ["POST", "/@nova/booking/1", "action"],
    ["POST", "/@nova/visit", "beacon"],
    ["GET", "/@nova/visit", "page"],
    ["GET", "/@nova/sound/1", "media"],
    ["POST", "/@nova/heard/1", "beacon"],
    ["GET", "/@nova/card", "action"],
    ["GET", "/@card", "page"],
    ["GET", "/@nova/booking/1", "page"],
  ])("%s %s: %s", (method, path, kind) => {
    expect(artistPageRouteKind(method, path)).toBe(kind);
  });
});

describe("artistPageCsp", () => {
  it("names no other host and nothing unsafe", () => {
    const csp = artistPageCsp("abc");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/https?:|unsafe|\*|data:|media-src/);
    expect(artistPageCsp("abc", { hasSound: true })).toContain("media-src 'self'");
  });
});
