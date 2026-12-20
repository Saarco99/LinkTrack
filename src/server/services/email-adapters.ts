import "server-only";
import { env } from "@/lib/env";
import { EmailGmailAdapter } from "@/server/channels/email-gmail";
import { EmailSmtpAdapter } from "@/server/channels/email-smtp";
import { googleEndpoints, type GoogleClient } from "@/server/channels/gmail-api";
import type { AutomaticChannelAdapter } from "@/server/channels/types";
import type { EmailAccountCredentials } from "@/server/repositories/channel-accounts";

/**
 * The Google client "Connect Gmail" and Gmail sending use: the same one as
 * "Continue with Google". Null without both GOOGLE_CLIENT_ values.
 */
export function gmailClient(): GoogleClient | null {
  const config = env();
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) return null;
  return {
    clientId: config.GOOGLE_CLIENT_ID,
    clientSecret: config.GOOGLE_CLIENT_SECRET,
    endpoints: googleEndpoints(config.GMAIL_CONNECT_FAKE_GOOGLE_URL),
    fetch: (input, init) => fetch(input, init),
  };
}

/**
 * The adapter for an account's send method. A connected Gmail keeps sending
 * while GMAIL_CONNECT_ENABLED is off (the flag only hides the button); it
 * needs the Google client, and without one its sends pause as a login problem.
 */
export function emailAdapterFor(
  account: EmailAccountCredentials,
  client: GoogleClient | null = account.method === "gmail" ? gmailClient() : null,
): AutomaticChannelAdapter {
  if (account.method === "smtp") return new EmailSmtpAdapter(account);
  if (client === null) {
    return {
      channel: "email",
      mode: "automatic",
      send: async () => ({ kind: "not_delivered", code: "auth_failed" }),
    };
  }
  return new EmailGmailAdapter(
    {
      id: account.id,
      fromName: account.fromName,
      fromEmail: account.fromEmail,
      refreshToken: account.gmail.refreshToken,
    },
    { client },
  );
}
