import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** 128 random bits: unguessable, so a plain SHA-256 is enough to store it. */
export const LISTEN_TOKEN_BYTES = 16;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const HASH_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface IssuedListenToken {
  /** Goes into the delivered message only. Never stored, never logged. */
  token: string;
  /** What the database keeps. */
  hash: string;
}

export function hashListenToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("base64url");
}

export function generateListenToken(): IssuedListenToken {
  const token = randomBytes(LISTEN_TOKEN_BYTES).toString("base64url");
  return { token, hash: hashListenToken(token) };
}

/** Cheap shape check before any database lookup. */
export function isListenTokenFormat(value: string): boolean {
  return TOKEN_PATTERN.test(value);
}

/** Compares in constant time, as CLAUDE.md §6 requires. */
export function listenTokenMatches(token: string, storedHash: string): boolean {
  if (!isListenTokenFormat(token) || !HASH_PATTERN.test(storedHash)) return false;
  return timingSafeEqual(
    Buffer.from(hashListenToken(token), "base64url"),
    Buffer.from(storedHash, "base64url"),
  );
}
