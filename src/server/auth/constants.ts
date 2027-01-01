// Kept apart from auth.ts so the proxy can import it without the server auth stack.
export const AUTH_COOKIE_PREFIX = "linktrack";
/**
 * Set by Better Auth for ten minutes, between the password and the code of a
 * two-step sign-in. Anybody can send one: it says where to lead a visitor,
 * never who they are.
 */
export const TWO_FACTOR_COOKIE = { cookiePrefix: AUTH_COOKIE_PREFIX, cookieName: "two_factor" };
export const SIGNUP_CLOSED_CODE = "SIGNUP_CLOSED";
/** A copy without a licence that already has its one account (ADR 0005). */
export const PERSONAL_COPY_CODE = "PERSONAL_COPY";
/** A licensed copy at the number of accounts its licence allows. */
export const ACCOUNT_LIMIT_CODE = "ACCOUNT_LIMIT";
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
