import { getOAuthState } from "better-auth/api";
import { signsUpAsListener } from "@/server/domain/listener-profile";
import { isProviderCallback } from "./google";

/**
 * Whether a new account is a listener's (ADR-0007). It travels like the time
 * zone (sign-up-time-zone.ts), also through Google. A sign-up that says
 * nothing is an artist's.
 */
export async function signUpAsListener(
  context: { path?: string; body?: unknown } | null,
): Promise<boolean> {
  if (!context) return false;
  return signsUpAsListener(isProviderCallback(context.path) ? await getOAuthState() : context.body);
}
