import { describe, expect, it } from "vitest";
import { isListenLinkOpen, listenLinkExpiresAt } from "./links";

const now = new Date("2026-12-15T12:00:00Z");
const open = { tokenHash: "hash", expiresAt: new Date("2026-12-16T00:00:00Z"), revokedAt: null };

describe("isListenLinkOpen", () => {
  it("is open with a token, before expiry and not revoked", () => {
    expect(isListenLinkOpen(open, now)).toBe(true);
  });

  it("is closed without a token, after expiry, when revoked or without an expiry", () => {
    expect(isListenLinkOpen({ ...open, tokenHash: null }, now)).toBe(false);
    expect(isListenLinkOpen({ ...open, expiresAt: now }, now)).toBe(false);
    expect(isListenLinkOpen({ ...open, revokedAt: now }, now)).toBe(false);
    expect(isListenLinkOpen({ ...open, expiresAt: null }, now)).toBe(false);
  });
});

describe("listenLinkExpiresAt", () => {
  it("adds whole days to the moment of issue", () => {
    expect(listenLinkExpiresAt(now, 30)).toEqual(new Date("2027-01-14T12:00:00Z"));
    expect(listenLinkExpiresAt(now, 1)).toEqual(new Date("2026-12-16T12:00:00Z"));
  });
});
