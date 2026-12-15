import { describe, expect, it } from "vitest";
import { currentKeyPrefix, decrypt, DecryptionError, encrypt, usesCurrentKey } from "./encryption";
import { createKeyring } from "./keyring";

const keyA = Buffer.alloc(32, 1).toString("base64");
const keyB = Buffer.alloc(32, 2).toString("base64");
const ringA = createKeyring(keyA);
const ringB = createKeyring(keyB);
const ringBWithA = createKeyring(keyB, [keyA]);

function failureOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof DecryptionError) return error.reason;
    throw error;
  }
  throw new Error("expected a DecryptionError");
}

/** Flips one bit in the given part of a stored value. */
function tamper(value: string, part: 2 | 3): string {
  const parts = value.split(".");
  const bytes = Buffer.from(parts[part]!, "base64url");
  bytes[0] = bytes[0]! ^ 1;
  parts[part] = bytes.toString("base64url");
  return parts.join(".");
}

describe("encrypt and decrypt", () => {
  it("round-trips text, including non-ASCII and empty strings", () => {
    for (const plaintext of [
      "smtp-password",
      "https://www.dropbox.com/s?rlkey=x&raw=1",
      "",
      "דמו 🎧",
    ]) {
      expect(decrypt("credentials", encrypt("credentials", plaintext, ringA), ringA)).toBe(
        plaintext,
      );
    }
  });

  it("stores the format version and key id, and never the plaintext", () => {
    const value = encrypt("asset-url", "secret-link", ringA);
    expect(value.startsWith(`v1.${ringA.current.id}.`)).toBe(true);
    expect(value.split(".")).toHaveLength(4);
    expect(value).not.toContain("secret-link");
  });

  it("uses a fresh IV every time", () => {
    const first = encrypt("credentials", "same", ringA);
    const second = encrypt("credentials", "same", ringA);
    expect(first).not.toBe(second);
    expect(first.split(".")[2]).not.toBe(second.split(".")[2]);
  });

  it("rejects a tampered ciphertext or IV", () => {
    const value = encrypt("credentials", "smtp-password", ringA);
    expect(failureOf(() => decrypt("credentials", tamper(value, 3), ringA))).toBe(
      "authentication_failed",
    );
    expect(failureOf(() => decrypt("credentials", tamper(value, 2), ringA))).toBe(
      "authentication_failed",
    );
  });

  it("does not decrypt a value under another purpose", () => {
    const value = encrypt("asset-url", "secret-link", ringA);
    expect(failureOf(() => decrypt("credentials", value, ringA))).toBe("authentication_failed");
  });

  it("rejects a value whose key id was swapped", () => {
    const value = encrypt("credentials", "smtp-password", ringA);
    const swapped = value.replace(ringA.current.id, ringB.current.id);
    expect(failureOf(() => decrypt("credentials", swapped, ringBWithA))).toBe(
      "authentication_failed",
    );
  });

  it("reports an unknown key without trying other keys", () => {
    const value = encrypt("credentials", "smtp-password", ringA);
    expect(failureOf(() => decrypt("credentials", value, ringB))).toBe("unknown_key");
  });

  it("rejects malformed values", () => {
    const valid = encrypt("credentials", "x", ringA);
    const [, keyId, iv, sealed] = valid.split(".");
    for (const value of [
      "",
      "plain text",
      `v2.${keyId}.${iv}.${sealed}`,
      `v1.${keyId}.${iv}`,
      `v1.${keyId}.${iv}.${sealed}.extra`,
      `v1..${iv}.${sealed}`,
      `v1.${keyId}.${iv}.not+base64url`,
      `v1.${keyId}.AAAA.${sealed}`,
      `v1.${keyId}.${iv}.AAAA`,
    ]) {
      expect(failureOf(() => decrypt("credentials", value, ringA))).toBe("malformed");
    }
  });

  it("never puts the value in the error message", () => {
    const value = tamper(encrypt("credentials", "smtp-password", ringA), 3);
    const error = (() => {
      try {
        decrypt("credentials", value, ringA);
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(DecryptionError);
    expect(String(error)).not.toContain(value);
    expect(String(error)).not.toContain("smtp-password");
  });
});

describe("rotation support", () => {
  it("reads values under a previous key and writes under the current one", () => {
    const old = encrypt("credentials", "smtp-password", ringA);
    expect(decrypt("credentials", old, ringBWithA)).toBe("smtp-password");
    expect(usesCurrentKey(old, ringBWithA)).toBe(false);

    const rotated = encrypt("credentials", decrypt("credentials", old, ringBWithA), ringBWithA);
    expect(usesCurrentKey(rotated, ringBWithA)).toBe(true);
    expect(rotated.startsWith(currentKeyPrefix(ringBWithA))).toBe(true);
    expect(decrypt("credentials", rotated, ringB)).toBe("smtp-password");
  });
});
