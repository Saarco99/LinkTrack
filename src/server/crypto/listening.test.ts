import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createKeyring } from "./keyring";
import {
  DOWNLOAD_URL_TTL_MS,
  hashIp,
  LISTEN_SESSION_MAX_AGE_MS,
  signDownload,
  signListenSession,
  verifyDownload,
  verifyListenSession,
} from "./listening";

const keyA = Buffer.alloc(32, 1).toString("base64");
const keyB = Buffer.alloc(32, 2).toString("base64");
const ring = createKeyring(keyA);
const now = new Date("2026-12-15T12:00:00Z");
const linkId = randomUUID();

describe("listen session ids", () => {
  it("round-trips a fresh id for its own link", () => {
    const signed = signListenSession(linkId, now, ring);
    const claim = verifyListenSession(signed, linkId, now, ring);
    expect(claim?.issuedAt).toEqual(now);
    expect(claim?.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(signed.startsWith(claim?.sessionId ?? "-")).toBe(true);
  });

  it("issues a new random id on every render", () => {
    expect(signListenSession(linkId, now, ring)).not.toBe(signListenSession(linkId, now, ring));
  });

  it("refuses another link's id, a changed id or time, and another key", () => {
    const signed = signListenSession(linkId, now, ring);
    const [id = "", issued = "", signature = ""] = signed.split(".");
    expect(verifyListenSession(signed, randomUUID(), now, ring)).toBeNull();
    expect(verifyListenSession(`${randomUUID()}.${issued}.${signature}`, linkId, now, ring)).toBe(
      null,
    );
    expect(verifyListenSession(`${id}.${Number(issued) - 1}.${signature}`, linkId, now, ring)).toBe(
      null,
    );
    expect(verifyListenSession(signed, linkId, now, createKeyring(keyB))).toBeNull();
    expect(verifyListenSession("garbage", linkId, now, ring)).toBeNull();
  });

  it("keeps ids signed with the previous key valid during a rotation", () => {
    const signed = signListenSession(linkId, now, ring);
    expect(verifyListenSession(signed, linkId, now, createKeyring(keyB, [keyA]))).not.toBeNull();
  });

  it("expires after a day and refuses ids from the future", () => {
    const signed = signListenSession(linkId, now, ring);
    const later = new Date(now.getTime() + LISTEN_SESSION_MAX_AGE_MS + 1);
    expect(verifyListenSession(signed, linkId, later, ring)).toBeNull();
    const earlier = new Date(now.getTime() - 5 * 60 * 1000);
    expect(verifyListenSession(signed, linkId, earlier, ring)).toBeNull();
  });
});

describe("download grants", () => {
  it("are valid for their link until they expire", () => {
    const grant = signDownload({ linkId }, now, ring);
    const asQuery = { expires: String(grant.expires), signature: grant.signature };
    expect(verifyDownload({ linkId }, asQuery, now, ring)).toBe(true);
    expect(verifyDownload({ linkId: randomUUID() }, asQuery, now, ring)).toBe(false);
    const expired = new Date(now.getTime() + DOWNLOAD_URL_TTL_MS);
    expect(verifyDownload({ linkId }, asQuery, expired, ring)).toBe(false);
  });

  it("are for one track of a release only", () => {
    const [first, second] = [randomUUID(), randomUUID()];
    const grant = signDownload({ linkId, trackId: first }, now, ring);
    const asQuery = { expires: String(grant.expires), signature: grant.signature };
    expect(verifyDownload({ linkId, trackId: first }, asQuery, now, ring)).toBe(true);
    expect(verifyDownload({ linkId, trackId: second }, asQuery, now, ring)).toBe(false);
    expect(verifyDownload({ linkId }, asQuery, now, ring)).toBe(false);
  });

  it("refuses a pushed-back expiry, missing parts and foreign keys", () => {
    const grant = signDownload({ linkId }, now, ring);
    const extended = { expires: String(grant.expires + 1000), signature: grant.signature };
    expect(verifyDownload({ linkId }, extended, now, ring)).toBe(false);
    expect(
      verifyDownload({ linkId }, { expires: null, signature: grant.signature }, now, ring),
    ).toBe(false);
    expect(
      verifyDownload({ linkId }, { expires: String(grant.expires), signature: null }, now, ring),
    ).toBe(false);
    const asQuery = { expires: String(grant.expires), signature: grant.signature };
    expect(verifyDownload({ linkId }, asQuery, now, createKeyring(keyB))).toBe(false);
  });
});

describe("hashIp", () => {
  it("is stable within a UTC day and unrelated across days and keys", () => {
    const morning = new Date("2026-12-15T00:00:01Z");
    const evening = new Date("2026-12-15T23:59:59Z");
    const nextDay = new Date("2026-12-16T00:00:01Z");
    const hash = hashIp("203.0.113.9", morning, ring);
    expect(hashIp("203.0.113.9", evening, ring)).toBe(hash);
    expect(hashIp("203.0.113.9", nextDay, ring)).not.toBe(hash);
    expect(hashIp("203.0.113.10", morning, ring)).not.toBe(hash);
    expect(hashIp("203.0.113.9", morning, createKeyring(keyB))).not.toBe(hash);
    expect(hash).not.toContain("203");
  });
});
