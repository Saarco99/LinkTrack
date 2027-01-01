import { describe, expect, it } from "vitest";
import { artistPageCsp, artistPageRoute, artistPageRouteKind } from "./artist-page-security";

describe("artistPageRoute", () => {
  it.each([
    ["/@nova", "/artist-page/nova"],
    ["/%40nova", "/artist-page/nova"],
    ["/@nova/picture/1", "/artist-page/nova/picture/1"],
  ])("leads %s to %s", (path, route) => {
    expect(artistPageRoute(path)).toBe(route);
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
    ["GET", "/@nova/booking/1", "page"],
  ])("%s %s: %s", (method, path, kind) => {
    expect(artistPageRouteKind(method, path)).toBe(kind);
  });
});

describe("artistPageCsp", () => {
  it("names no other host and nothing unsafe", () => {
    const csp = artistPageCsp("abc");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/https?:|unsafe|\*|data:/);
  });
});
