import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { env } from "@/lib/env";
import { AUTH_COOKIE_PREFIX, SIGNUP_CLOSED_CODE } from "@/server/auth/constants";
import {
  hashPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  verifyPassword,
} from "@/server/auth/password";
import { logger } from "@/lib/logger";
import { db } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { countUsers, createOwnedWorkspace } from "@/server/services/workspaces";
import { decideSignUp } from "@/server/domain/signup";

const log = logger.child({ component: "auth" });

function createAuth() {
  const config = env();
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
    },
    advanced: {
      cookiePrefix: AUTH_COOKIE_PREFIX,
      useSecureCookies: config.APP_URL.startsWith("https://"),
      database: { generateId: "uuid" },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 5 },
        "/two-factor/verify-totp": { window: 60, max: 5 },
        "/two-factor/verify-backup-code": { window: 60, max: 5 },
      },
    },
    // No data leaves the instance (PROJECT_CONTEXT §7). Better Auth's telemetry is
    // already off by default; this makes the choice explicit.
    telemetry: { enabled: false },
    databaseHooks: {
      user: {
        create: {
          before: async () => {
            const decision = decideSignUp({
              existingUserCount: await countUsers(),
              allowSignup: config.ALLOW_SIGNUP,
            });
            if (!decision.allowed) {
              throw new APIError("FORBIDDEN", {
                code: SIGNUP_CLOSED_CODE,
                message: "Sign-up is closed on this instance.",
              });
            }
          },
          after: async (createdUser) => {
            await createOwnedWorkspace({ userId: createdUser.id, userName: createdUser.name });
            log.info("user signed up", { userId: createdUser.id });
          },
        },
      },
    },
    plugins: [twoFactor({ issuer: "LinkTrack" }), nextCookies()],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };

/** Built on first use so `next build` can import this module without runtime env. */
export function getAuth(): Auth {
  globalForAuth.linktrackAuth ??= createAuth();
  return globalForAuth.linktrackAuth;
}
