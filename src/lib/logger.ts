import { logLevelSchema, logLevels, type LogLevel } from "@/lib/env";

export const REDACTED = "[redacted]";

const SENSITIVE_KEY =
  /pass(word)?|secret|token|authorization|cookie|api[-_]?key|credential|encryption[-_]?key|totp|backup[-_]?code|^otp$/i;

const STRING_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // Credentials inside URLs: postgres://user:password@host, smtp://user:pass@host
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, `$1${REDACTED}@`],
  // Listening-page tokens, and the keys of "Sent to you" in their place: /l/<token>[/...]
  [/\/l\/[A-Za-z0-9_~-]+/g, `/l/${REDACTED}`],
  // Catalog-page tokens: /c/<token>[/...]
  [/\/c\/[A-Za-z0-9_-]+/g, `/c/${REDACTED}`],
  // Shared report tokens: /r/<token>
  [/\/r\/[A-Za-z0-9_-]+/g, `/r/${REDACTED}`],
  // Invitations to a private pool: /join/<token>
  [/\/join\/[A-Za-z0-9_-]+/g, `/join/${REDACTED}`],
  // SoundCloud secret-link tokens: soundcloud.com/artist/track/s-AbC123
  [/\/s-[A-Za-z0-9]+/g, `/s-${REDACTED}`],
  // Query strings carry signed URLs, Dropbox keys and tokens.
  [/(https?:\/\/[^\s?#"']+)\?[^\s#"']*/g, `$1?${REDACTED}`],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${REDACTED}`],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // Contacts' WhatsApp numbers, as stored and in a chat link: a failed query
  // names the values it was given.
  [/\bwa\.me\/\+?\d+/g, "wa.me/[phone]"],
  [/(?<![A-Za-z0-9+/=])\+[1-9]\d{6,}/g, "[phone]"],
  // A search for part of a number.
  [/%\d{4,}%/g, "%[phone]%"],
];

export function redactString(input: string): string {
  return STRING_RULES.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    input,
  );
}

const MAX_DEPTH = 6;

export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[circular]";
  if (depth >= MAX_DEPTH) return "[truncated]";
  seen.add(value);

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      stack: value.stack ? redactString(value.stack) : undefined,
      cause: value.cause === undefined ? undefined : redact(value.cause, depth + 1, seen),
    };
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen));

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1, seen),
    ]),
  );
}

export type LogContext = Record<string, unknown>;

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
  child(bindings: LogContext): Logger;
}

interface LoggerOptions {
  level: LogLevel;
  bindings?: LogContext;
  write?: (line: string) => void;
  now?: () => Date;
}

export function createLogger({
  level,
  bindings = {},
  write = (line) => process.stdout.write(`${line}\n`),
  now = () => new Date(),
}: LoggerOptions): Logger {
  const threshold = logLevels.indexOf(level);

  const log = (entryLevel: LogLevel, message: string, context?: LogContext) => {
    if (logLevels.indexOf(entryLevel) < threshold) return;
    const entry = redact({ ...bindings, ...context }) as LogContext;
    write(
      JSON.stringify({
        time: now().toISOString(),
        level: entryLevel,
        msg: redactString(message),
        ...entry,
      }),
    );
  };

  return {
    debug: (message, context) => log("debug", message, context),
    info: (message, context) => log("info", message, context),
    warn: (message, context) => log("warn", message, context),
    error: (message, context) => log("error", message, context),
    child: (childBindings) =>
      createLogger({ level, bindings: { ...bindings, ...childBindings }, write, now }),
  };
}

// The logger must work before env() has been validated (it reports env errors),
// so it reads LOG_LEVEL on its own and falls back to "info" when it is invalid.
const configuredLevel = logLevelSchema.safeParse(process.env.LOG_LEVEL);

export const logger = createLogger({
  level: configuredLevel.success ? configuredLevel.data : "info",
});
