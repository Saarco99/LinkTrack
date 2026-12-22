import { createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

/**
 * A licence is what lets a copy have many accounts and plans (ADR 0005). It is
 * signed with the maintainer's private key, which never leaves the
 * maintainer's computer; the app holds only public keys. Without a valid one
 * the copy is a personal copy. This keeps honest teams honest: faking one
 * takes a code change, not a setting.
 */
export const LICENCE_FEATURES = ["accounts", "plans"] as const;
export type LicenceFeature = (typeof LICENCE_FEATURES)[number];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");

export const licencePayloadSchema = z.object({
  v: z.literal(1),
  licensee: z.string().trim().min(1).max(200),
  // The web address's host name the licence is for (APP_URL), lower case.
  host: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9.-]+$/)
    .max(253),
  issuedAt: day,
  // The last day the licence is good for (UTC), or null for no end.
  expiresAt: day.nullable(),
  maxAccounts: z.number().int().min(1).nullable(),
  features: z.array(z.enum(LICENCE_FEATURES)),
});
export type LicencePayload = z.infer<typeof licencePayloadSchema>;

export type VerifiedLicence =
  { ok: true; licence: LicencePayload } | { ok: false; reason: "malformed" | "bad_signature" };

export type LicenceStanding =
  | { mode: "licensed"; licence: LicencePayload }
  | { mode: "personal"; reason: "missing" | "invalid" | "wrong_host" | "expired" };

/** An Ed25519 public key from its raw 32 bytes in base64url (a JWK's `x`). */
export function publicKeyFromRaw(x: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
}

export function signLicence(payload: LicencePayload, privateKey: KeyObject): string {
  const body = Buffer.from(JSON.stringify(licencePayloadSchema.parse(payload))).toString(
    "base64url",
  );
  return `${body}.${sign(null, Buffer.from(body), privateKey).toString("base64url")}`;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

export function verifyLicence(token: string, publicKeys: readonly KeyObject[]): VerifiedLicence {
  const parts = token.trim().split(".");
  const [body, signature] = parts;
  if (parts.length !== 2 || !body || !signature) return { ok: false, reason: "malformed" };
  if (!BASE64URL.test(body) || !BASE64URL.test(signature)) {
    return { ok: false, reason: "malformed" };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const parsed = licencePayloadSchema.safeParse(payload);
  if (!parsed.success) return { ok: false, reason: "malformed" };
  const signed = publicKeys.some((key) =>
    verify(null, Buffer.from(body), key, Buffer.from(signature, "base64url")),
  );
  return signed ? { ok: true, licence: parsed.data } : { ok: false, reason: "bad_signature" };
}

/**
 * Whether a verified licence counts on this copy now. The date is compared on
 * every call, so a licence that ends takes effect without a restart.
 */
export function judgeLicence(
  verified: VerifiedLicence | null,
  { appHost, now }: { appHost: string; now: Date },
): LicenceStanding {
  if (verified === null) return { mode: "personal", reason: "missing" };
  if (!verified.ok) return { mode: "personal", reason: "invalid" };
  const { licence } = verified;
  if (licence.host !== appHost.toLowerCase()) return { mode: "personal", reason: "wrong_host" };
  if (licence.expiresAt !== null && licence.expiresAt < now.toISOString().slice(0, 10)) {
    return { mode: "personal", reason: "expired" };
  }
  return { mode: "licensed", licence };
}
