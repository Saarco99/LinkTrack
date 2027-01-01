import { betterAuth } from "better-auth";
import { eq } from "drizzle-orm";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { env } from "@/lib/env";
import {
  ACCOUNT_LIMIT_CODE,
  ACCOUNT_SUSPENDED_CODE,
  AUTH_COOKIE_PREFIX,
  DISPOSABLE_EMAIL_CODE,
  SESSION_IDLE_SECONDS,
  PERSONAL_COPY_CODE,
  SESSION_REFRESH_SECONDS,
  SIGNUP_CLOSED_CODE,
} from "@/server/auth/constants";
import {
  hashPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  verifyPassword,
} from "@/server/auth/password";
import { logger } from "@/lib/logger";
import { db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import {
  createOwnedWorkspace,
  currentSignUpDecision,
  refusesDisposableEmail,
  removeNewAccountOverLimit,
  userExists,
} from "@/server/services/workspaces";
import { visitorAppearance } from "@/server/domain/app-theme";
import { SITE_THEME_COOKIE } from "@/server/domain/site-theme";
import { saveAppearance } from "@/server/repositories/appearance";
import { privatePoolsAreFor } from "@/server/repositories/private-pool-access";
import { poolIsOpenTo } from "@/server/services/listeners";
import { hasDevice, moveDevice } from "@/server/services/phone-devices";
import { sendAccountEmail, systemMailAccount } from "@/server/services/system-mail";
import { EMAIL_VERIFIED_PATH, RESET_PASSWORD_PATH } from "@/lib/auth-paths";
import { googleProvider, refusesProviderSession } from "./google";
import { AUTH_RATE_LIMITS } from "./rate-limits";
import { signUpAsListener } from "./sign-up-side";
import { signUpTimeZone } from "./sign-up-time-zone";

const log = logger.child({ component: "auth" });

/**
 * Account emails go out without being awaited, so a request takes as long for
 * an address with an account as for one without: response time must not tell
 * a visitor which addresses are signed up. `sendAccountEmail` never throws.
 */
function sendInBackground(...args: Parameters<typeof sendAccountEmail>): void {
  void sendAccountEmail(...args);
}

/**
 * Every emailed link lands on LinkTrack's own page for it, whichever request
 * asked for the email: Better Auth takes the callback from the request, and
 * defaults to "/" or nothing. The page then shows the outcome, or the error
 * Better Auth appended.
 */
export function withCallback(url: string, path: string): string {
  const link = new URL(url);
  link.searchParams.set("callbackURL", path);
  return link.toString();
}

function createAuth() {
  const config = env();
  // Confirming addresses and resetting passwords both need the instance's own
  // mailbox. Without one, sign-up works as before (the first user always gets
  // in) and a forgotten password is reset with `pnpm auth:reset-password`.
  const mailer = systemMailAccount(config) !== null;
  const appUrl = (path: string) => new URL(path, config.APP_URL).toString();
  const google = googleProvider(config);
  return betterAuth({
    appName: "LinkTrack",
    baseURL: config.APP_URL,
    secret: config.AUTH_SECRET,
    trustedOrigins: [config.APP_URL],
    database: drizzleAdapter(db(), { provider: "pg", schema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      autoSignIn: true,
      // Better Auth's defaults, named here so `pnpm auth:reset-password` is
      // guaranteed to use the same hasher as sign-in.
      password: { hash: hashPassword, verify: verifyPassword },
      // No session until the address is confirmed. Sign-up then answers the
      // same way for a taken address as for a new one (no enumeration), and
      // the owner of the taken address gets an email instead.
      requireEmailVerification: mailer,
      ...(mailer
        ? {
            sendResetPassword: async ({ user, url }) => {
              sendInBackground(
                { address: user.email, name: user.name },
                { kind: "reset", name: user.name, url: withCallback(url, RESET_PASSWORD_PATH) },
              );
            },
            // An existing account means the instance has users, so sign-up
            // is closed exactly when ALLOW_SIGNUP is off. Then nobody can sign
            // up at all, and the email would only be noise in that inbox.
            onExistingUserSignUp: async ({ user }) => {
              if (!config.ALLOW_SIGNUP) return;
              sendInBackground(
                { address: user.email, name: user.name },
                {
                  kind: "existingAccount",
                  name: user.name,
                  signInUrl: appUrl("/sign-in"),
                  resetUrl: appUrl("/forgot-password"),
                },
              );
            },
          }
        : {}),
      resetPasswordTokenExpiresIn: 30 * 60,
      // A reset is often a sign that someone else got in: every session ends.
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: mailer
      ? {
          sendOnSignUp: true,
          // A sign-in with the right password but an unconfirmed address
          // gets a fresh link.
          sendOnSignIn: true,
          // The link only confirms the address. Signing in from it would skip
          // the second factor: the two-factor plugin guards /sign-in/* only.
          autoSignInAfterVerification: false,
          expiresIn: 60 * 60,
          sendVerificationEmail: async ({ user, url }) => {
            // Better Auth still sends it when the sign-up was refused after the
            // account was saved (removeNewAccountOverLimit): its link would
            // lead nowhere.
            if (!(await userExists(user.id))) return;
            sendInBackground(
              { address: user.email, name: user.name },
              { kind: "verify", name: user.name, url: withCallback(url, EMAIL_VERIFIED_PATH) },
            );
          },
        }
      : undefined,
    // A Google account joins an existing LinkTrack account only when Google
    // confirmed the email and the LinkTrack account confirmed it too (Better
    // Auth's defaults), so nobody takes over an account through an address
    // they never proved. New Google users pass the same sign-up rule as
    // everyone else (the user.create hook below).
    socialProviders: google ? { google } : {},
    // It ends only the sessions that have not run out, and would leave the
    // notifications of the others on (ADR-0009). No page uses it, and
    // /revoke-sessions ends them all.
    disabledPaths: ["/revoke-other-sessions"],
    // Reset tokens and two-factor challenge ids are stored as SHA-256
    // hashes, so a copy of the verification table does not hand out live
    // reset links. Rows stored in plain text before still match.
    verification: { storeIdentifier: "hashed" },
    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      useSecureCookies: config.APP_URL.startsWith("https://"),
      database: { generateId: "uuid" },
    },
    rateLimit: {
      enabled: true,
      // Counters live in Postgres (the rate_limit table): they survive a
      // restart and hold across several web processes, unlike memory.
      storage: "database",
      window: 60,
      max: 100,
      customRules: AUTH_RATE_LIMITS,
    },
    // No data leaves the instance (PROJECT_CONTEXT §7). Better Auth's telemetry is
    // already off by default; this makes the choice explicit.
    telemetry: { enabled: false },
    // A device left signed in is a way in for whoever finds it: a sign-in
    // that goes a day without use ends, and using the app keeps it going.
    session: {
      expiresIn: SESSION_IDLE_SECONDS,
      updateAge: SESSION_REFRESH_SECONDS,
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            const [owner] = await db()
              .select({
                twoFactorEnabled: schema.user.twoFactorEnabled,
                suspendedAt: schema.user.suspendedAt,
              })
              .from(schema.user)
              .where(eq(schema.user.id, session.userId));
            // A suspended account gets no session by any sign-in method, and its
            // own code so the sign-in page says why (Google passes it back as
            // ?error=). The reason stays with the admin.
            if (owner?.suspendedAt) {
              throw new APIError("FORBIDDEN", {
                code: ACCOUNT_SUSPENDED_CODE,
                message: "This account is suspended.",
              });
            }
            if (!google) return;
            const refused = refusesProviderSession({
              path: context?.path,
              twoFactorEnabled: owner?.twoFactorEnabled ?? false,
            });
            if (refused) return false;
          },
          // Turning two-step sign-in on or off replaces the session of whoever
          // did it, and deletes the old one right after this.
          after: async (created, context) => {
            const before = context?.context.session?.session;
            if (!before || before.userId !== created.userId) return;
            await moveDevice({
              userId: created.userId,
              fromSessionId: before.id,
              toSessionId: created.id,
            }).catch((error: unknown) => log.error("could not keep notifications on", { error }));
          },
        },
        delete: {
          // Deleting a session ends its notifications (db/schema/push.ts). This
          // is the only place that deletes one because it ran out, and not
          // because somebody wanted it to end: Better Auth tidies up while it
          // looks who is signed in. With notifications on, the row stays, and
          // whatever ends all of somebody's sessions finds it. A session that
          // ran out signs nobody in, whether the row is there or not.
          before: async (ended, context) => {
            const isTidiedUp = context?.path === "/get-session" && ended.expiresAt < new Date();
            if (isTidiedUp && (await hasDevice(ended.id))) return false;
          },
        },
      },
      user: {
        create: {
          before: async (newUser, context) => {
            // Until a pool opens, there are no listener accounts to sign up for.
            const listener = await signUpAsListener(context);
            if (listener && !(await hasPoolFor(newUser.email))) {
              throw new APIError("FORBIDDEN", SIGN_UP_REFUSALS.signup_closed);
            }
            const decision = await currentSignUpDecision(newUser.email);
            if (!decision.allowed) {
              // The code says why, also to Google sign-up, which passes it back as ?error=.
              throw new APIError("FORBIDDEN", SIGN_UP_REFUSALS[decision.reason]);
            }
            // The first account owns the instance, so it needs a workspace.
            if (listener && decision.reason === "first_user") {
              throw new APIError("FORBIDDEN", SIGN_UP_REFUSALS.signup_closed);
            }
            if (refusesDisposableEmail(newUser.email, listener)) {
              throw new APIError("FORBIDDEN", {
                code: DISPOSABLE_EMAIL_CODE,
                message: "Throwaway email addresses cannot sign up.",
              });
            }
          },
          // Runs once the account is saved. Sign-ups at the same moment can all
          // pass the check above; this one is locked, and removes an account
          // that came in over the limit before it gets a workspace.
          after: async (createdUser, context) => {
            const refused = await removeNewAccountOverLimit(createdUser);
            if (refused) {
              log.info("sign-up refused after a race", { reason: refused });
              throw new APIError("FORBIDDEN", SIGN_UP_REFUSALS[refused]);
            }
            // A listener has no workspace (ADR-0007).
            const listener = await signUpAsListener(context);
            if (!listener) {
              await createOwnedWorkspace({
                userId: createdUser.id,
                userName: createdUser.name,
                timeZone: await signUpTimeZone(context),
              });
            }
            // The page they signed up on was light: so is the app, until they choose.
            if (context?.getCookie(SITE_THEME_COOKIE) === "light") {
              await saveAppearance(createdUser.id, visitorAppearance("light")).catch(
                // The account is there: colours are no reason to say that it failed.
                (error: unknown) => log.error("could not keep the light theme", { error }),
              );
            }
            log.info("user signed up", { userId: createdUser.id, listener });
          },
        },
      },
    },
    plugins: [twoFactor({ issuer: "LinkTrack" }), nextCookies()],
  });
}

/** The pool for everybody, or private ones: a listener account is for either. */
const hasPoolFor = async (email: string): Promise<boolean> =>
  (await poolIsOpenTo(email)) || privatePoolsAreFor(email);

const SIGN_UP_REFUSALS = {
  signup_closed: { code: SIGNUP_CLOSED_CODE, message: "Sign-up is closed on this instance." },
  personal_copy: {
    code: PERSONAL_COPY_CODE,
    message: "This personal copy of LinkTrack has room for one account.",
  },
  account_limit: {
    code: ACCOUNT_LIMIT_CODE,
    message: "This copy of LinkTrack has no room for more accounts.",
  },
} as const;

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };

/** Built on first use so `next build` can import this module without runtime env. */
export function getAuth(): Auth {
  globalForAuth.linktrackAuth ??= createAuth();
  return globalForAuth.linktrackAuth;
}
