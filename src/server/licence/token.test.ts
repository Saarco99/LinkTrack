import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { testLicence } from "@tests/support/licence";
import { TEST_PUBLIC_KEY } from "./keys";
import { judgeLicence, publicKeyFromRaw, verifyLicence } from "./token";

const testKey = publicKeyFromRaw(TEST_PUBLIC_KEY);
const now = new Date("2027-03-10T12:00:00Z");

describe("verifyLicence", () => {
  it("accepts a token signed with a known key", () => {
    const result = verifyLicence(testLicence({ licensee: "Example Records" }), [testKey]);
    expect(result).toMatchObject({ ok: true, licence: { licensee: "Example Records", v: 1 } });
  });

  it("accepts a token with a trailing newline, as pasted from a file", () => {
    expect(verifyLicence(`  ${testLicence()}\n`, [testKey]).ok).toBe(true);
  });

  it("refuses a token whose payload was changed", () => {
    const [, signature] = testLicence().split(".");
    const payload = Buffer.from(
      JSON.stringify({
        v: 1,
        licensee: "Someone",
        host: "localhost",
        issuedAt: "2026-12-22",
        expiresAt: null,
        maxAccounts: 9999,
        features: ["accounts", "plans"],
      }),
    ).toString("base64url");
    expect(verifyLicence(`${payload}.${signature}`, [testKey])).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a token signed with another key", () => {
    const other = generateKeyPairSync("ed25519").publicKey;
    expect(verifyLicence(testLicence(), [other])).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("refuses a signature of the wrong length without throwing", () => {
    const [body] = testLicence().split(".");
    for (const signature of ["AAAA", "A".repeat(200)]) {
      expect(verifyLicence(`${body}.${signature}`, [testKey])).toEqual({
        ok: false,
        reason: "bad_signature",
      });
    }
  });

  it.each(["", "nonsense", "a.b.c", "abc.", `${Buffer.from("{}").toString("base64url")}.xx`])(
    "calls %j malformed",
    (token) => {
      expect(verifyLicence(token, [testKey])).toMatchObject({ ok: false });
    },
  );

  it("calls a signed payload that is not a licence malformed", () => {
    expect(verifyLicence("e30.AAAA", [testKey])).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("judgeLicence", () => {
  const verified = (overrides = {}) => verifyLicence(testLicence(overrides), [testKey]);

  it("is personal without a licence", () => {
    expect(judgeLicence(null, { appHost: "localhost", now })).toEqual({
      mode: "personal",
      reason: "missing",
    });
  });

  it("is personal with a token that does not verify", () => {
    expect(
      judgeLicence({ ok: false, reason: "bad_signature" }, { appHost: "localhost", now }),
    ).toEqual({ mode: "personal", reason: "invalid" });
  });

  it("is licensed on the host it names, in any letter case", () => {
    expect(judgeLicence(verified(), { appHost: "LocalHost", now }).mode).toBe("licensed");
  });

  it("is personal on another host, also a subdomain", () => {
    expect(
      judgeLicence(verified({ host: "linktrack.app" }), { appHost: "www.linktrack.app", now }),
    ).toEqual({ mode: "personal", reason: "wrong_host" });
  });

  it("stays good through its last day and ends after it", () => {
    const lastDay = verified({ expiresAt: "2027-03-10" });
    expect(judgeLicence(lastDay, { appHost: "localhost", now }).mode).toBe("licensed");
    expect(
      judgeLicence(lastDay, { appHost: "localhost", now: new Date("2027-03-11T00:00:00Z") }),
    ).toEqual({ mode: "personal", reason: "expired" });
  });
});
