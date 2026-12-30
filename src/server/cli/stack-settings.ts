import { z } from "zod";
import { EnvError, parseEnv } from "@/lib/env";

/** The parts of the Docker stack that read LinkTrack's settings when they start. */
const PARTS = ["migrate", "web", "worker"] as const;

/** What `docker compose config --format json` prints, as far as the check needs it. */
const stackSchema = z.object({
  services: z.record(
    z.string(),
    z.object({
      environment: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
        .optional(),
    }),
  ),
});

/**
 * Why LinkTrack would not start with these settings, one line for each reason,
 * or an empty list. Each part gets settings of its own, so each is checked. A
 * line names the setting and the rule, never the value.
 */
export function settingsProblems(stack: unknown): string[] {
  const parsed = stackSchema.safeParse(stack);
  if (!parsed.success) return ["the Docker stack could not be read"];

  const missing: string[] = [];
  const refusedBy = new Map<string, string[]>();
  for (const part of PARTS) {
    const service = parsed.data.services[part];
    if (!service) {
      missing.push(`the Docker stack has no ${part}`);
      continue;
    }
    const settings = Object.entries(service.environment ?? {}).map(([name, value]) => [
      name,
      // Compose writes each dollar sign of a value twice.
      value === null ? undefined : String(value).replaceAll("$$", () => "$"),
    ]);
    try {
      parseEnv(Object.fromEntries(settings));
    } catch (error) {
      if (!(error instanceof EnvError)) throw error;
      for (const issue of error.issues)
        refusedBy.set(issue, [...(refusedBy.get(issue) ?? []), part]);
    }
  }
  return [...missing, ...[...refusedBy].map(([issue, parts]) => `${issue} (${parts.join(", ")})`)];
}
