import { parseArgs } from "node:util";
import { z } from "zod";

export const ADMIN_GRANT_USAGE = "admin:grant <email> [--revoke]";

const argsSchema = z.object({
  email: z.string().trim().pipe(z.email()),
  revoke: z.boolean(),
});

export type AdminGrantArgs = z.infer<typeof argsSchema>;

export type ParsedAdminGrantArgs =
  { ok: true; args: AdminGrantArgs } | { ok: false; issues: string[] };

export function parseAdminGrantArgs(argv: string[]): ParsedAdminGrantArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { revoke: { type: "boolean", default: false } },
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
    revoke: parsed.values.revoke,
  });
  if (!result.success) {
    return { ok: false, issues: result.error.issues.map((issue) => issue.message) };
  }
  return { ok: true, args: result.data };
}
