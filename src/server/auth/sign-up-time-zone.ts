import { getOAuthState } from "better-auth/api";
import { timeZoneFromBrowser } from "@/server/domain/artist-time-zone";
import { isProviderCallback } from "./google";

/**
 * The browser's time zone for a new account. The sign-up form sends it with
 * the other fields. With Google there is no form: the button gives it to
 * Better Auth, which keeps it here with the sign-in it started and has it
 * again when Google sends the person back. Google never sees it.
 */
export async function signUpTimeZone(
  context: { path?: string; body?: unknown } | null,
): Promise<string | undefined> {
  if (!context) return undefined;
  return timeZoneFromBrowser(
    isProviderCallback(context.path) ? await getOAuthState() : context.body,
  );
}
