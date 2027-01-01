import { describe, expect, it } from "vitest";
import { authenticatorLink } from "./authenticator-link";

const URI =
  "otpauth://totp/LinkTrack:nova%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=LinkTrack&digits=6&period=30";

describe("authenticatorLink", () => {
  it("leaves the choice of the app to Android", () => {
    expect(authenticatorLink(URI, "android", "linktrack.app")).toBe(URI);
  });

  it("opens Apple's own app on an iPhone, which then knows the site", () => {
    const link = authenticatorLink(URI, "ios", "linktrack.app");
    expect(link).toMatch(/^apple-otpauth:\/\/totp\/LinkTrack:nova%40example\.com\?/);
    const params = new URL(link).searchParams;
    expect(params.get("issuer")).toBe("linktrack.app");
    expect(params.get("secret")).toBe("JBSWY3DPEHPK3PXP");
    expect(params.get("digits")).toBe("6");
    expect(params.get("period")).toBe("30");
  });
});
