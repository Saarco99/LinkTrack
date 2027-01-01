import path from "node:path";
import { z } from "zod";
import { ARTIST_PAGE_MODES } from "@/server/domain/artist-page/mode";
import { PRIVATE_POOLS_MODES } from "@/server/domain/private-pool";
import { SENT_TO_YOU_MODES } from "@/server/domain/sent-to-you";
import { POOL_MODES } from "@/server/domain/pool-access";

export const logLevels = ["debug", "info", "warn", "error"] as const;
export const logLevelSchema = z.enum(logLevels);
export type LogLevel = z.infer<typeof logLevelSchema>;

const booleanFlag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const encryptionKey = z
  .string()
  .refine((value) => /^[A-Za-z0-9+/]+={0,2}$/.test(value), "must be base64")
  .refine(
    (value) => Buffer.from(value, "base64").length === 32,
    "must decode to exactly 32 bytes (generate with: openssl rand -base64 32)",
  );

// Old keys kept readable while `pnpm keys:rotate` re-encrypts their data.
const encryptionKeyList = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== ""),
  )
  .pipe(z.array(encryptionKey));

const oneLine = z.string().refine((value) => !/[\r\n]/.test(value), "must be one line");

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: "must be a postgres:// URL" }),
    APP_URL: z.url({ protocol: /^https?$/, error: "must be an http(s) URL" }),
    AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
    ENCRYPTION_KEY: encryptionKey,
    ENCRYPTION_KEY_PREVIOUS: encryptionKeyList.default([]),
    ALLOW_SIGNUP: booleanFlag,
    // The only address that may create the first account. Optional; the
    // server install sets it, so nobody can claim a fresh public instance.
    OWNER_EMAIL: z.email({ error: "must be an email address" }).optional(),
    LOG_LEVEL: logLevelSchema.default("info"),
    // Uploaded audio. Relative paths resolve from the working directory.
    UPLOADS_DIR: z.string().default("./data/uploads"),
    // The home page's launch video: an absolute path to an MP4 on the server,
    // kept out of the repository (docs/DEPLOY.md). Optional: without it, or
    // when the file is missing, the home page shows no video.
    LAUNCH_VIDEO_PATH: oneLine
      .pipe(
        z
          .string()
          .max(1000)
          .refine((value) => path.isAbsolute(value), "must be an absolute path"),
      )
      .optional(),
    // Storage each workspace may use for uploads, in MB. 0 means no limit.
    STORAGE_LIMIT_MB: z.coerce.number().int().min(0).max(10_000_000).default(1024),
    // The licence the maintainer signs for the hosted site (ADR 0005). Without
    // a valid one for this APP_URL, the copy is a personal copy: one account
    // and everything in Basic. Never logged.
    LINKTRACK_LICENCE: oneLine.pipe(z.string().max(4000)).optional(),
    // Where "Teams and groups" on the Plans page asks people to write. Optional:
    // without it the box is hidden. The track pool needs it.
    SUPPORT_EMAIL: z.email({ error: "must be an email address" }).optional(),
    // Turns on Basic, Pro and Max (src/server/domain/plans.ts): every workspace
    // then gets its plan's storage instead of STORAGE_LIMIT_MB.
    PLANS_ENABLED: booleanFlag,
    // Listener accounts and the track pool (ADR-0007). "testers" opens them only
    // for those an admin added (pool_tester) and the addresses in POOL_TESTERS.
    POOL_MODE: z.enum(POOL_MODES).default("off"),
    POOL_TESTERS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((email) => email.trim().toLowerCase())
          .filter((email) => email !== ""),
      )
      .pipe(z.array(z.email({ error: "must be email addresses with a comma between them" }))),
    // Public pages of artists at /@name (ADR-0010). "testers" has them only for
    // platform admins and the people on the list in Admin, Testers. It was
    // called "admins" before there was a list.
    ARTIST_PAGES: z
      .enum([...ARTIST_PAGE_MODES, "admins"])
      .default("testers")
      .transform((mode) => (mode === "admins" ? "testers" : mode)),
    // The list "Sent to you" in the inbox (ADR-0011). "testers" has it only for
    // platform admins and the people on the list in Admin, Testers.
    SENT_TO_YOU: z.enum(SENT_TO_YOU_MODES).default("testers"),
    // Private pools (ADR-0012), which are being built: "off" until they can be used.
    PRIVATE_POOLS: z.enum(PRIVATE_POOLS_MODES).default("off"),
    // Sells Pro and Max through Polar (polar.sh), the legal seller. Optional:
    // without the key nothing can be bought (docs/DEPLOY.md, "Selling plans").
    POLAR_ACCESS_TOKEN: oneLine.pipe(z.string().min(10).max(300)).optional(),
    // The key is from sandbox.polar.sh, where test cards work and no money moves.
    POLAR_SANDBOX: booleanFlag,
    // Testing only: a fake Polar on this machine. Anything but localhost is
    // refused, so a stray value can never hand the key to a third party.
    POLAR_FAKE_URL: z
      .url({
        protocol: /^https?$/,
        hostname: /^(localhost|127\.0\.0\.1)$/,
        error: "must be a http://localhost URL",
      })
      .optional(),
    // Optional, for the admin health screen: the file scripts/server/backup.sh
    // touches after each backup, and the running code's version.
    BACKUP_STATUS_FILE: z.string().optional(),
    // Optional, for the worker: where it asks whether the web app still answers,
    // so it can email the site admins when it does not (docker-compose.yml).
    WEB_HEALTH_URL: z.url({ protocol: /^https?$/ }).optional(),
    APP_VERSION: oneLine.optional(),
    // The instance's own mailbox for account emails (address confirmation,
    // password reset). Optional: without a host, those features stay off.
    SYSTEM_SMTP_HOST: z
      .string()
      .regex(/^[A-Za-z0-9.-]+$/, "must be a host name, without a scheme or port")
      .optional(),
    SYSTEM_SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
    SYSTEM_SMTP_SECURITY: z.enum(["tls", "starttls", "none"]).default("starttls"),
    SYSTEM_SMTP_USERNAME: oneLine.optional(),
    SYSTEM_SMTP_PASSWORD: z.string().optional(),
    SYSTEM_MAIL_FROM: z.email({ error: "must be an email address" }).optional(),
    SYSTEM_MAIL_FROM_NAME: oneLine.pipe(z.string().min(1).max(100)).default("LinkTrack"),
    // "Continue with Google" on the sign-in and sign-up pages. Optional: both
    // set turns it on, neither leaves it off (docs/DEPLOY.md).
    GOOGLE_CLIENT_ID: oneLine.pipe(z.string().min(1).max(300)).optional(),
    GOOGLE_CLIENT_SECRET: oneLine.pipe(z.string().min(1).max(300)).optional(),
    // "Connect Gmail" in Email settings: sends through the Gmail API with the
    // same Google client, asking only for the gmail.send scope. Also needs
    // both GOOGLE_CLIENT_ values (docs/DEPLOY.md, section 5a).
    GMAIL_CONNECT_ENABLED: booleanFlag,
    // Testing only: sends every Google request of "Connect Gmail" (consent
    // page, tokens, sending, revoking) to a fake Google on this machine.
    // Anything but localhost is refused, so a stray value can never hand
    // tokens to a third party.
    GMAIL_CONNECT_FAKE_GOOGLE_URL: z
      .url({
        protocol: /^https?$/,
        hostname: /^(localhost|127\.0\.0\.1)$/,
        error: "must be a http://localhost URL",
      })
      .optional(),
    // "Connect SoundCloud" in Settings -> Profile: the key of an app registered
    // with SoundCloud. Optional: both set turns it on, neither leaves it off
    // (docs/DEPLOY.md, section 5b).
    SOUNDCLOUD_CLIENT_ID: oneLine.pipe(z.string().min(1).max(300)).optional(),
    SOUNDCLOUD_CLIENT_SECRET: oneLine.pipe(z.string().min(1).max(300)).optional(),
    // Testing only: sends every SoundCloud API request of "Connect SoundCloud"
    // to a fake SoundCloud on this machine. Anything but localhost is refused,
    // so a stray value can never hand tokens to a third party.
    SOUNDCLOUD_FAKE_URL: z
      .url({
        protocol: /^https?$/,
        hostname: /^(localhost|127\.0\.0\.1)$/,
        error: "must be a http://localhost URL",
      })
      .optional(),
  })
  .superRefine((value, context) => {
    if (value.SYSTEM_SMTP_HOST && !value.SYSTEM_MAIL_FROM) {
      context.addIssue({
        code: "custom",
        path: ["SYSTEM_MAIL_FROM"],
        message: "is required when SYSTEM_SMTP_HOST is set",
      });
    }
    // Listeners are people who confirmed their address, which takes a mailer.
    if (value.POOL_MODE !== "off" && !value.SYSTEM_SMTP_HOST) {
      context.addIssue({
        code: "custom",
        path: ["SYSTEM_SMTP_HOST"],
        message: "is required when POOL_MODE is not off",
      });
    }
    // Whoever loses a track or the pool has to be able to answer (ADR-0007).
    if (value.POOL_MODE !== "off" && !value.SUPPORT_EMAIL) {
      context.addIssue({
        code: "custom",
        path: ["SUPPORT_EMAIL"],
        message: "is required when POOL_MODE is not off",
      });
    }
    if (Boolean(value.GOOGLE_CLIENT_ID) !== Boolean(value.GOOGLE_CLIENT_SECRET)) {
      context.addIssue({
        code: "custom",
        path: [value.GOOGLE_CLIENT_ID ? "GOOGLE_CLIENT_SECRET" : "GOOGLE_CLIENT_ID"],
        message: "is required when the other GOOGLE_CLIENT_ variable is set",
      });
    }
    if (Boolean(value.SOUNDCLOUD_CLIENT_ID) !== Boolean(value.SOUNDCLOUD_CLIENT_SECRET)) {
      context.addIssue({
        code: "custom",
        path: [value.SOUNDCLOUD_CLIENT_ID ? "SOUNDCLOUD_CLIENT_SECRET" : "SOUNDCLOUD_CLIENT_ID"],
        message: "is required when the other SOUNDCLOUD_CLIENT_ variable is set",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "EnvError";
  }
}

/**
 * Validates an env source. Error messages name the variable and the rule only,
 * never the value, so secrets cannot leak into logs through a failed start.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // Compose files pass unset variables as empty strings; treat them as missing.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ""),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((issue) => {
        const name = issue.path.join(".");
        return issue.code === "invalid_type" && cleaned[name] === undefined
          ? `${name}: is required`
          : `${name}: ${issue.message}`;
      }),
    );
  }
  return result.data;
}

let cached: Env | undefined;

/**
 * Parsed lazily so `next build` can import server modules without runtime
 * secrets. `instrumentation.ts` and the worker call it at startup to fail fast.
 */
export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
