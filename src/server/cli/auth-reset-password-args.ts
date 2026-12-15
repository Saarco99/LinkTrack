import { parseArgs } from "node:util";
import { z } from "zod";

export const RESET_PASSWORD_USAGE = "auth:reset-password <email> [--disable-two-factor]";

const argsSchema = z.object({
  // Better Auth checks sign-in emails with z.email() too, so every address
  // that can sign in passes.
  email: z.string().trim().pipe(z.email()),
  disableTwoFactor: z.boolean(),
});

export type ResetPasswordArgs = z.infer<typeof argsSchema>;

export type ParsedResetPasswordArgs =
  { ok: true; args: ResetPasswordArgs } | { ok: false; issues: string[] };

export function parseResetPasswordArgs(argv: string[]): ParsedResetPasswordArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { "disable-two-factor": { type: "boolean", default: false } },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    // node:util reports unknown options and misused flags as TypeErrors.
    if (error instanceof TypeError) return { ok: false, issues: [error.message] };
    throw error;
  }
  if (parsed.positionals.length !== 1) {
    return { ok: false, issues: ["expected exactly one email address"] };
  }

  const result = argsSchema.safeParse({
    email: parsed.positionals[0],
    disableTwoFactor: parsed.values["disable-two-factor"],
  });
  if (!result.success) {
    return { ok: false, issues: result.error.issues.map((issue) => issue.message) };
  }
  return { ok: true, args: result.data };
}
