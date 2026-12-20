import { cookies } from "next/headers";
import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import { gmailClient } from "@/server/services/email-adapters";
import {
  finishGmailConnect,
  GMAIL_CALLBACK_PATH,
  GMAIL_STATE_COOKIE,
  gmailConnectEnabled,
  gmailRedirectUri,
} from "@/server/services/gmail-connect";

function backToSettings(outcome: string): Response {
  const url = new URL("/settings/email", env().APP_URL);
  url.searchParams.set("gmail", outcome);
  // The code and state in this request's address must not reach another site.
  return new Response(null, {
    status: 303,
    headers: {
      Location: url.toString(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * Google sends the artist back here after "Connect Gmail". The state cookie
 * is single-use: it is deleted whatever the outcome.
 */
export async function GET(request: Request) {
  const member = await findMember();
  if (!member) return Response.redirect(new URL("/sign-in", env().APP_URL), 303);
  const store = await cookies();
  const cookie = store.get(GMAIL_STATE_COOKIE)?.value;
  store.delete({ name: GMAIL_STATE_COOKIE, path: GMAIL_CALLBACK_PATH });

  const client = gmailClient();
  if (!gmailConnectEnabled() || client === null) return backToSettings("off");
  const result = await finishGmailConnect(client, {
    query: new URL(request.url).searchParams,
    cookie,
    member: { workspaceId: member.membership.workspaceId, userId: member.user.id },
    redirectUri: gmailRedirectUri(),
  });
  return backToSettings(result.ok ? "connected" : result.error);
}
