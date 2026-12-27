import type { Env } from "@/lib/env";
import { env } from "@/lib/env";

/**
 * "Continue with Google" (maintainer request, 2026-12-17). Google only tells
 * LinkTrack the person's name, email and whether Google confirmed that email;
 * nothing about LinkTrack goes back to Google beyond the sign-in itself
 * (docs/PROJECT_CONTEXT.md §7). Off unless both values are set.
 */
export function googleProvider(config: Pick<Env, "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">) {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) return null;
  return {
    clientId: config.GOOGLE_CLIENT_ID,
    clientSecret: config.GOOGLE_CLIENT_SECRET,
    // Shows Google's account chooser, so a shared computer does not sign in
    // with whichever Google account happens to be open.
    prompt: "select_account" as const,
  };
}

export function googleSignInEnabled(): boolean {
  return googleProvider(env()) !== null;
}

/** Better Auth's path for the provider's return trip, such as "/callback/google". */
const PROVIDER_CALLBACK_PREFIX = "/callback/";

export function isProviderCallback(path: string | undefined): boolean {
  return (path ?? "").startsWith(PROVIDER_CALLBACK_PREFIX);
}

/**
 * Better Auth asks for the second factor after a password sign-in only. An
 * account with two-factor sign-in on must not get a session through Google
 * without it, so the provider callback is refused and the page says to use
 * email, password and code instead.
 */
export function refusesProviderSession(input: {
  path: string | undefined;
  twoFactorEnabled: boolean;
}): boolean {
  return input.twoFactorEnabled && isProviderCallback(input.path);
}
