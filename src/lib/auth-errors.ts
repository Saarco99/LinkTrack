export type AuthErrorKey =
  | "signupClosed"
  | "personalCopy"
  | "accountLimit"
  | "disposableEmail"
  | "invalidCredentials"
  | "accountExists"
  | "passwordLength"
  | "invalidCode"
  | "locked"
  | "sessionExpired"
  | "rateLimited"
  | "emailNotVerified"
  | "invalidToken"
  | "googleNotLinked"
  | "googleTwoFactor"
  | "accountSuspended"
  | "generic";

const BY_CODE: Record<string, AuthErrorKey> = {
  SIGNUP_CLOSED: "signupClosed",
  PERSONAL_COPY: "personalCopy",
  ACCOUNT_LIMIT: "accountLimit",
  DISPOSABLE_EMAIL: "disposableEmail",
  INVALID_EMAIL_OR_PASSWORD: "invalidCredentials",
  INVALID_PASSWORD: "invalidCredentials",
  // Same wording whether or not the email exists, to avoid confirming accounts.
  USER_ALREADY_EXISTS: "accountExists",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "accountExists",
  PASSWORD_TOO_SHORT: "passwordLength",
  PASSWORD_TOO_LONG: "passwordLength",
  INVALID_CODE: "invalidCode",
  INVALID_BACKUP_CODE: "invalidCode",
  ACCOUNT_TEMPORARILY_LOCKED: "locked",
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: "locked",
  INVALID_TWO_FACTOR_COOKIE: "sessionExpired",
  EMAIL_NOT_VERIFIED: "emailNotVerified",
  INVALID_TOKEN: "invalidToken",
  TOKEN_EXPIRED: "invalidToken",
  // Codes Better Auth puts in `?error=` after Google sends the person back.
  account_not_linked: "googleNotLinked",
  unable_to_create_session: "googleTwoFactor",
  ACCOUNT_SUSPENDED: "accountSuspended",
};

/** Maps a Better Auth client error to a message key under "auth.errors". */
export function authErrorKey(
  error: { status?: number; code?: string } | null | undefined,
): AuthErrorKey {
  if (!error) return "generic";
  if (error.status === 429) return "rateLimited";
  return (error.code && BY_CODE[error.code]) || "generic";
}
