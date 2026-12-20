import "server-only";
import { env } from "@/lib/env";
import { polarProvider } from "./polar";
import type { BillingProvider } from "./types";

/** The payment company this server sells through, or null when it sells nothing. */
export function billingProvider(): BillingProvider | null {
  const { POLAR_ACCESS_TOKEN, POLAR_SANDBOX, POLAR_FAKE_URL } = env();
  if (!POLAR_ACCESS_TOKEN) return null;
  return polarProvider({
    accessToken: POLAR_ACCESS_TOKEN,
    sandbox: POLAR_SANDBOX,
    ...(POLAR_FAKE_URL ? { apiUrl: POLAR_FAKE_URL } : {}),
  });
}
