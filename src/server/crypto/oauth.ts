import { createHash, timingSafeEqual } from "node:crypto";

/** PKCE S256 (RFC 7636): the challenge sent to the provider for a verifier kept here. */
export function codeChallengeOf(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Compares the returned OAuth `state` with the stored one in constant time. */
export function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
