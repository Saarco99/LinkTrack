import path from "node:path";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { z } from "zod";
import { licencePayloadSchema, type LicencePayload } from "@/server/licence/token";

export const KEYGEN_USAGE = "licence:keygen --out <folder outside the repository>";
export const SIGN_USAGE =
  "licence:sign --key <private key file> --licensee <name> --host <host name> [--max-accounts N] [--expires YYYY-MM-DD]";

type Parsed<T> = { ok: true; args: T } | { ok: false; issues: string[] };

function readArgs(argv: string[], options: ParseArgsOptionsConfig) {
  try {
    return { ok: true as const, values: parseArgs({ args: argv, options, strict: true }).values };
  } catch (error) {
    // node:util reports unknown options and misused flags as TypeErrors.
    if (error instanceof TypeError) return { ok: false as const, issues: [error.message] };
    throw error;
  }
}

/**
 * The private key must never land in the repository, where one `git add .`
 * would publish it, so a folder inside the working directory is refused.
 */
export function parseKeygenArgs(argv: string[], cwd: string): Parsed<{ out: string }> {
  const read = readArgs(argv, { out: { type: "string" } });
  if (!read.ok) return read;
  const out = read.values.out;
  if (typeof out !== "string" || !path.isAbsolute(out)) {
    return { ok: false, issues: ["--out must be an absolute folder path"] };
  }
  const inside = path.relative(path.resolve(cwd), path.resolve(out));
  if (!inside.startsWith("..") && !path.isAbsolute(inside)) {
    return {
      ok: false,
      issues: ["--out must be outside this folder, so the key is never committed"],
    };
  }
  return { ok: true, args: { out: path.resolve(out) } };
}

const signSchema = z.object({
  key: z.string().min(1),
  licensee: z.string(),
  host: z.string(),
  maxAccounts: z
    .string()
    .regex(/^\d+$/, "--max-accounts must be a whole number")
    .transform(Number)
    .optional(),
  expires: z.string().optional(),
});

export function parseSignArgs(
  argv: string[],
  today: string,
): Parsed<{ key: string; payload: LicencePayload }> {
  const read = readArgs(argv, {
    key: { type: "string" },
    licensee: { type: "string" },
    host: { type: "string" },
    "max-accounts": { type: "string" },
    expires: { type: "string" },
  });
  if (!read.ok) return read;
  const { values } = read;
  const options = signSchema.safeParse({ ...values, maxAccounts: values["max-accounts"] });
  if (!options.success) {
    return {
      ok: false,
      issues: options.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    };
  }
  const { key, licensee, host, maxAccounts, expires } = options.data;
  const payload = licencePayloadSchema.safeParse({
    v: 1,
    licensee,
    host,
    issuedAt: today,
    expiresAt: expires ?? null,
    maxAccounts: maxAccounts ?? null,
    features: ["accounts", "plans"],
  });
  if (!payload.success) {
    return {
      ok: false,
      issues: payload.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    };
  }
  if (payload.data.expiresAt !== null && payload.data.expiresAt < today) {
    return { ok: false, issues: ["--expires is in the past"] };
  }
  return { ok: true, args: { key: path.resolve(key), payload: payload.data } };
}
