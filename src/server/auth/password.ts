import { randomBytes } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";

// The Better Auth config and the reset command both take the hasher and the
// length limits from here, so a password set from the shell is hashed and
// checked exactly like one chosen at sign-up.
export { hashPassword, verifyPassword };

export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/password-limits";

/** 192 random bits, written as 32 base64url characters. */
const GENERATED_PASSWORD_BYTES = 24;

export function generatePassword(): string {
  return randomBytes(GENERATED_PASSWORD_BYTES).toString("base64url");
}
