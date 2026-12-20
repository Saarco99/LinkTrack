import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { keyring, type Keyring, type MasterKey } from "./keyring";

/** A page left open longer than this stops counting; reload it to continue. */
export const LISTEN_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** How long the redirect from /download to the file stays usable. */
export const DOWNLOAD_URL_TTL_MS = 5 * 60 * 1000;
// Clocks of several processes, or a browser that sends a stale page, may differ.
const CLOCK_SKEW_MS = 60 * 1000;

const SESSION_INFO = "linktrack/v1/sign/listen-session";
const DOWNLOAD_INFO = "linktrack/v1/sign/listen-download";
const IP_HASH_INFO = "linktrack/v1/ip-hash/";

const SIGNED_SESSION =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(\d{1,15})\.([A-Za-z0-9_-]{43})$/;
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/;

function mac(key: MasterKey, info: string, payload: string): Buffer {
  return createHmac("sha256", key.derive(info)).update(payload, "utf8").digest();
}

/** Accepts a signature from any key in the ring, so a key rotation does not cut open pages off. */
function verifyMac(ring: Keyring, info: string, payload: string, signature: string): boolean {
  if (!SIGNATURE.test(signature)) return false;
  const given = Buffer.from(signature, "base64url");
  return ring.all.some((key) => timingSafeEqual(mac(key, info, payload), given));
}

export interface ListenSessionClaim {
  /** Becomes `listen_session.id` when the first valid beacon arrives. */
  sessionId: string;
  issuedAt: Date;
}

/**
 * The session id handed to a listening page when it renders: a random id plus
 * the time, signed together with the link id (ADR-0003 §5). Nothing is stored
 * until a beacon brings it back, so link scanners that only GET leave no rows.
 */
export function signListenSession(
  linkId: string,
  now: Date = new Date(),
  ring: Keyring = keyring(),
): string {
  const sessionId = randomUUID();
  const issuedAt = now.getTime();
  const payload = `${linkId}.${sessionId}.${issuedAt}`;
  return `${sessionId}.${issuedAt}.${mac(ring.current, SESSION_INFO, payload).toString("base64url")}`;
}

/** Null for a forged, foreign, future or expired session id. */
export function verifyListenSession(
  value: string,
  linkId: string,
  now: Date = new Date(),
  ring: Keyring = keyring(),
): ListenSessionClaim | null {
  const match = SIGNED_SESSION.exec(value);
  if (!match) return null;
  const [, sessionId = "", issuedPart = "", signature = ""] = match;
  const issuedAt = Number(issuedPart);
  const age = now.getTime() - issuedAt;
  if (age < -CLOCK_SKEW_MS || age > LISTEN_SESSION_MAX_AGE_MS) return null;
  if (!verifyMac(ring, SESSION_INFO, `${linkId}.${sessionId}.${issuedPart}`, signature)) {
    return null;
  }
  return { sessionId, issuedAt: new Date(issuedAt) };
}

export interface DownloadGrant {
  expires: number;
  signature: string;
}

/** The file a grant is for. `trackId` says which track of a release; a single track has none. */
export interface DownloadTarget {
  linkId: string;
  trackId?: string | null;
}

const grantPayload = ({ linkId, trackId }: DownloadTarget, expires: string) =>
  trackId ? `${linkId}.${trackId}.${expires}` : `${linkId}.${expires}`;

/** A short-lived grant for one file of a link, so /download can log once and redirect. */
export function signDownload(
  target: DownloadTarget,
  now: Date = new Date(),
  ring: Keyring = keyring(),
): DownloadGrant {
  const expires = now.getTime() + DOWNLOAD_URL_TTL_MS;
  return {
    expires,
    signature: mac(ring.current, DOWNLOAD_INFO, grantPayload(target, String(expires))).toString(
      "base64url",
    ),
  };
}

export function verifyDownload(
  target: DownloadTarget,
  grant: { expires: string | null; signature: string | null },
  now: Date = new Date(),
  ring: Keyring = keyring(),
): boolean {
  if (!grant.expires || !grant.signature || !/^\d{1,15}$/.test(grant.expires)) return false;
  const expires = Number(grant.expires);
  if (expires <= now.getTime() || expires > now.getTime() + DOWNLOAD_URL_TTL_MS + CLOCK_SKEW_MS) {
    return false;
  }
  return verifyMac(ring, DOWNLOAD_INFO, grantPayload(target, grant.expires), grant.signature);
}

/**
 * HMAC of the IP under a key derived for the current UTC day (ADR-0003 §5): the
 * same visitor gets unrelated hashes on two days, and no hash can be reversed
 * without ENCRYPTION_KEY.
 */
export function hashIp(ip: string, now: Date = new Date(), ring: Keyring = keyring()): string {
  const day = now.toISOString().slice(0, 10);
  return mac(ring.current, `${IP_HASH_INFO}${day}`, ip).toString("base64url");
}
