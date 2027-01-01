import {
  createECDH,
  createCipheriv,
  createHmac,
  createPrivateKey,
  ECDH,
  hkdfSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";

/*
 * A notification for a browser: encrypted for that device (RFC 8291, in the
 * format of RFC 8188), and signed so that its service knows who sends
 * (VAPID, RFC 8292). Written with Node's own functions, and checked against
 * the examples in the RFCs.
 */

const CURVE = "prime256v1";
const PUBLIC_KEY_BYTES = 65;
const AUTH_BYTES = 16;
const SALT_BYTES = 16;
const TAG_BYTES = 16;
const RECORD_SIZE = 4096;
/** Marks the last record; zeros may follow it. */
const LAST_RECORD = 2;
/**
 * Every message is filled up to this, or the length would tell the service
 * which of our few texts went out.
 */
const PADDED_BYTES = 1024;

const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** The two values that a browser makes for each subscription, base64url. */
export interface DeviceKeys {
  p256dh: string;
  auth: string;
}

/** Whether something can be encrypted for them: a point on the curve, and 16 bytes. */
export function areDeviceKeys({ p256dh, auth }: DeviceKeys): boolean {
  if (!BASE64URL.test(p256dh) || !BASE64URL.test(auth)) return false;
  const point = Buffer.from(p256dh, "base64url");
  if (point.length !== PUBLIC_KEY_BYTES || Buffer.from(auth, "base64url").length !== AUTH_BYTES) {
    return false;
  }
  try {
    ECDH.convertKey(point, CURVE);
    return true;
  } catch {
    return false;
  }
}

const derive = (key: Uint8Array, salt: Uint8Array, info: Uint8Array | string, length: number) =>
  Buffer.from(hkdfSync("sha256", key, salt, info, length));

/**
 * The body of the request. `salt`, `senderKey` and `padTo` are for the RFC's
 * example; each message has a salt and a key of its own.
 */
export function encryptForDevice(
  text: string,
  device: DeviceKeys,
  options: { salt?: Buffer; senderKey?: Buffer; padTo?: number } = {},
): Buffer {
  const salt = options.salt ?? randomBytes(SALT_BYTES);
  const sender = createECDH(CURVE);
  if (options.senderKey) sender.setPrivateKey(options.senderKey);
  else sender.generateKeys();
  const senderPublic = sender.getPublicKey();
  const devicePublic = Buffer.from(device.p256dh, "base64url");

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), devicePublic, senderPublic]);
  const shared = sender.computeSecret(devicePublic);
  const input = derive(shared, Buffer.from(device.auth, "base64url"), keyInfo, 32);
  const key = derive(input, salt, "Content-Encoding: aes128gcm\0", 16);
  const nonce = derive(input, salt, "Content-Encoding: nonce\0", 12);

  const content = Buffer.from(text, "utf8");
  const padding = Buffer.alloc(Math.max(0, (options.padTo ?? PADDED_BYTES) - content.length));
  const record = Buffer.concat([content, Buffer.from([LAST_RECORD]), padding]);
  if (record.length + TAG_BYTES > RECORD_SIZE) throw new RangeError("notification is too long");
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const sealed = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE);
  const header = [salt, recordSize, Buffer.from([senderPublic.length]), senderPublic];
  return Buffer.concat([...header, sealed]);
}

export interface SigningKeys {
  /** The point on P-256, base64url. */
  publicKey: string;
  /** The number it belongs to, base64url. A secret. */
  privateKey: string;
}

export function createSigningKeys(): SigningKeys {
  const pair = createECDH(CURVE);
  pair.generateKeys();
  // Node leaves out leading zeros of the private key; a JWK needs all 32 bytes.
  const secret = Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32);
  return {
    publicKey: pair.getPublicKey().toString("base64url"),
    privateKey: secret.toString("base64url"),
  };
}

function signingKey({ publicKey, privateKey }: SigningKeys): KeyObject {
  const point = Buffer.from(publicKey, "base64url");
  return createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
      d: privateKey,
    },
  });
}

/** RFC 8292 allows at most 24 hours. */
const SIGNED_FOR_SECONDS = 12 * 60 * 60;

/**
 * The Authorization header for one service. `contact` is where its people can
 * reach us, an https address; left out when there is none.
 */
export function signForService(
  keys: SigningKeys,
  { origin, contact, now }: { origin: string; contact: string | null; now: Date },
): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = {
    aud: origin,
    exp: Math.floor(now.getTime() / 1000) + SIGNED_FOR_SECONDS,
    ...(contact === null ? {} : { sub: contact }),
  };
  const content = `${encode({ typ: "JWT", alg: "ES256" })}.${encode(claims)}`;
  const signature = sign("sha256", Buffer.from(content), {
    key: signingKey(keys),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${content}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}

/**
 * The Topic header (RFC 8030, at most 32 characters): a message that still
 * waits at the service is replaced by a newer one of the same kind. The service
 * reads it, so it is a code of the device's own and not the kind.
 */
export const topicFor = (kind: string, device: DeviceKeys): string =>
  createHmac("sha256", Buffer.from(device.auth, "base64url"))
    .update(`linktrack/topic/${kind}`)
    .digest("base64url")
    .slice(0, 32);
