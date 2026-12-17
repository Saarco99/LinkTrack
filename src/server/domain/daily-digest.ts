import { z } from "zod";

export const dailyDigestPreferenceSchema = z.enum(["on", "off"]);

export type DailyDigestChangeError = "invalid" | "notOwner" | "unavailable";

/**
 * The digest goes to the workspace owner's own inbox, so only the owner may
 * turn it on or off, and only while the instance has a mailer to send it.
 */
export function decideDailyDigestChange(input: {
  role: string;
  mailerEnabled: boolean;
  value: unknown;
}): { ok: true; enabled: boolean } | { ok: false; error: DailyDigestChangeError } {
  if (input.role !== "owner") return { ok: false, error: "notOwner" };
  if (!input.mailerEnabled) return { ok: false, error: "unavailable" };
  const parsed = dailyDigestPreferenceSchema.safeParse(input.value);
  if (!parsed.success) return { ok: false, error: "invalid" };
  return { ok: true, enabled: parsed.data === "on" };
}

export interface DailyDigestActivity {
  opens: number;
  /** Links whose SoundCloud link was pressed; these are opens too, never plays. */
  soundcloud: number;
  plays: number;
  feedback: number;
  replies: number;
}

export interface DailyDigestDeliveryResult {
  sent: number;
  /** Already sent, being sent, or finally failed earlier: nothing to do. */
  skipped: number;
  /** Refused for good, or may have arrived: not sent again. */
  failed: number;
  /** Certainly not delivered; the job runs again to retry these. */
  retryable: number;
}

/** Returns the previous complete UTC calendar day. */
export function previousUtcDay(now: Date): { date: string; start: Date; end: Date } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  return { date: start.toISOString().slice(0, 10), start, end };
}
