import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

/** The browser's half of a notification (RFC 8291), for the tests. */
export function createPushDevice(privateKey?: Buffer, secret = randomBytes(16)) {
  const pair = createECDH("prime256v1");
  if (privateKey) pair.setPrivateKey(privateKey);
  else pair.generateKeys();
  const own = pair.getPublicKey();
  const derive = (key: Uint8Array, salt: Uint8Array, info: Uint8Array | string, length: number) =>
    Buffer.from(hkdfSync("sha256", key, salt, info, length));
  return {
    keys: { p256dh: own.toString("base64url"), auth: secret.toString("base64url") },
    decrypt(body: Buffer): string {
      const salt = body.subarray(0, 16);
      const idLength = body[20]!;
      const sender = body.subarray(21, 21 + idLength);
      const sealed = body.subarray(21 + idLength);
      const info = Buffer.concat([Buffer.from("WebPush: info\0"), own, sender]);
      const input = derive(pair.computeSecret(sender), secret, info, 32);
      const cipher = createDecipheriv(
        "aes-128-gcm",
        derive(input, salt, "Content-Encoding: aes128gcm\0", 16),
        derive(input, salt, "Content-Encoding: nonce\0", 12),
      );
      cipher.setAuthTag(sealed.subarray(-16));
      const record = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
      return record.subarray(0, record.lastIndexOf(2)).toString("utf8");
    },
  };
}
