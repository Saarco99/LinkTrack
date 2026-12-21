// Kept apart from auth.ts so the proxy can import it without the server auth stack.
export const AUTH_COOKIE_PREFIX = "linktrack";
export const SIGNUP_CLOSED_CODE = "SIGNUP_CLOSED";
/** Sent when somebody signs up with a throwaway address while plans are on. */
export const DISPOSABLE_EMAIL_CODE = "DISPOSABLE_EMAIL";
/** Sent when a suspended account tries to sign in, by any method. */
export const ACCOUNT_SUSPENDED_CODE = "ACCOUNT_SUSPENDED";

/**
 * A sign-in ends after this long without use. Using the app moves the end
 * forward (at most once an hour), so only an idle device is signed out.
 */
export const SESSION_IDLE_SECONDS = 24 * 60 * 60;
/** How often a used session has its end moved forward. */
export const SESSION_REFRESH_SECONDS = 60 * 60;
