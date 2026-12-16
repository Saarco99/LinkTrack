// Pages that account emails lead to. Shared by the auth config (server) and
// the auth forms (browser).

/** Where a confirmation link lands once the address is confirmed (signed out). */
export const EMAIL_VERIFIED_PATH = "/email-verified";

/** Where a password reset link lands, with ?token= or ?error=. */
export const RESET_PASSWORD_PATH = "/reset-password";
