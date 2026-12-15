import { z } from "zod";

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

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: "must be a postgres:// URL" }),
  APP_URL: z.url({ protocol: /^https?$/, error: "must be an http(s) URL" }),
  AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  ENCRYPTION_KEY: encryptionKey,
  ENCRYPTION_KEY_PREVIOUS: encryptionKeyList.default([]),
  ALLOW_SIGNUP: booleanFlag,
  LOG_LEVEL: logLevelSchema.default("info"),
  // Uploaded audio. Relative paths resolve from the working directory.
  UPLOADS_DIR: z.string().default("./data/uploads"),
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
