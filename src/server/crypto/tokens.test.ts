import { describe, expect, it } from "vitest";
import {
  generateListenToken,
  hashListenToken,
  isListenTokenFormat,
  LISTEN_TOKEN_BYTES,
  listenTokenMatches,
} from "./tokens";

describe("generateListenToken", () => {
  it("returns 128 random bits as URL-safe text, plus its hash", () => {
    const { token, hash } = generateListenToken();
    expect(LISTEN_TOKEN_BYTES).toBeGreaterThanOrEqual(16);
    expect(Buffer.from(token, "base64url")).toHaveLength(LISTEN_TOKEN_BYTES);
    expect(isListenTokenFormat(token)).toBe(true);
    expect(hash).toBe(hashListenToken(token));
    expect(hash).not.toContain(token);
  });

  it("never repeats", () => {
    const tokens = new Set(Array.from({ length: 2000 }, () => generateListenToken().token));
    expect(tokens.size).toBe(2000);
  });
});

describe("hashListenToken", () => {
  it("is a deterministic SHA-256 in base64url", () => {
    const { token } = generateListenToken();
    expect(hashListenToken(token)).toBe(hashListenToken(token));
    expect(hashListenToken(token)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("isListenTokenFormat", () => {
  it("rejects anything that is not a 22-character base64url token", () => {
    for (const value of [
      "",
      "short",
      "a".repeat(21),
      "a".repeat(23),
      `${"a".repeat(21)}/`,
      `${"a".repeat(21)}=`,
    ]) {
      expect(isListenTokenFormat(value)).toBe(false);
    }
  });
});

describe("listenTokenMatches", () => {
  it("accepts the token for its own hash only", () => {
    const issued = generateListenToken();
    const other = generateListenToken();
    expect(listenTokenMatches(issued.token, issued.hash)).toBe(true);
    expect(listenTokenMatches(other.token, issued.hash)).toBe(false);
  });

  it("returns false instead of throwing on malformed input", () => {
    const issued = generateListenToken();
    expect(listenTokenMatches("not-a-token", issued.hash)).toBe(false);
    expect(listenTokenMatches(issued.token, "short")).toBe(false);
    expect(listenTokenMatches(issued.token, "")).toBe(false);
  });
});
