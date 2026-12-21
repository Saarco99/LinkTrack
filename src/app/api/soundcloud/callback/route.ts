import { cookies } from "next/headers";
import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import {
  finishSoundCloudConnect,
  SOUNDCLOUD_CALLBACK_PATH,
  SOUNDCLOUD_STATE_COOKIE,
  soundCloudClient,
  soundCloudRedirectUri,
} from "@/server/services/soundcloud-connect";
import { runSoundCloudCheckSoon } from "@/server/services/soundcloud-soon";

function backToSettings(outcome: string): Response {
  const url = new URL("/settings/profile", env().APP_URL);
  url.searchParams.set("soundcloud", outcome);
  url.hash = "soundcloud";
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
 * SoundCloud sends the artist back here after "Connect SoundCloud". The state
 * cookie is single-use: it is deleted whatever the outcome.
 */
export async function GET(request: Request) {
  const member = await findMember();
  if (!member) return Response.redirect(new URL("/sign-in", env().APP_URL), 303);
  const store = await cookies();
  const cookie = store.get(SOUNDCLOUD_STATE_COOKIE)?.value;
  store.delete({ name: SOUNDCLOUD_STATE_COOKIE, path: SOUNDCLOUD_CALLBACK_PATH });

  const client = soundCloudClient();
  if (client === null) return backToSettings("off");
  const result = await finishSoundCloudConnect(client, {
    query: new URL(request.url).searchParams,
    cookie,
    member: {
      workspaceId: member.membership.workspaceId,
      userId: member.user.id,
      sessionId: member.sessionId,
    },
    redirectUri: soundCloudRedirectUri(),
  });
  if (!result.ok) return backToSettings(result.error);
  runSoundCloudCheckSoon();
  return backToSettings("connected");
}
