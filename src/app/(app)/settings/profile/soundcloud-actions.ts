"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { env } from "@/lib/env";
import { requireMember } from "@/server/auth/session";
import { requestSoundCloudCheck } from "@/server/repositories/soundcloud";
import {
  beginSoundCloudConnect,
  disconnectSoundCloud,
  SOUNDCLOUD_CALLBACK_PATH,
  SOUNDCLOUD_STATE_COOKIE,
  SOUNDCLOUD_STATE_MAX_AGE_SECONDS,
  soundCloudClient,
  soundCloudRedirectUri,
} from "@/server/services/soundcloud-connect";
import { runSoundCloudCheckSoon } from "@/server/services/soundcloud-soon";

export type SoundCloudActionState =
  | { status: "idle" }
  | { status: "queued" }
  | { status: "cooldown"; allowedAt: string }
  | { status: "error"; error: "off" | "notConnected" };

/**
 * "Connect SoundCloud": keeps the state and PKCE verifier in a short-lived,
 * encrypted, HttpOnly cookie scoped to the callback, then sends the artist to
 * SoundCloud. SameSite=Lax, because SoundCloud's redirect back is a top-level GET.
 */
export async function startSoundCloudConnectAction(): Promise<SoundCloudActionState> {
  const { user, membership } = await requireMember();
  const client = soundCloudClient();
  if (client === null) return { status: "error", error: "off" };
  const start = beginSoundCloudConnect(client, {
    workspaceId: membership.workspaceId,
    userId: user.id,
    redirectUri: soundCloudRedirectUri(),
  });
  (await cookies()).set(SOUNDCLOUD_STATE_COOKIE, start.cookie, {
    httpOnly: true,
    secure: env().APP_URL.startsWith("https:"),
    sameSite: "lax",
    path: SOUNDCLOUD_CALLBACK_PATH,
    maxAge: SOUNDCLOUD_STATE_MAX_AGE_SECONDS,
  });
  redirect(start.url);
}

/** "Check now", at most every 15 minutes; the check starts right after the answer. */
export async function checkSoundCloudNowAction(): Promise<SoundCloudActionState> {
  const { membership, sessionId } = await requireMember();
  if (soundCloudClient() === null) return { status: "error", error: "off" };
  const result = await requestSoundCloudCheck(membership.workspaceId, sessionId);
  if (!result.ok) {
    return result.error === "cooldown"
      ? { status: "cooldown", allowedAt: result.allowedAt.toISOString() }
      : { status: "error", error: "notConnected" };
  }
  runSoundCloudCheckSoon(result.checkId);
  refresh();
  return { status: "queued" };
}

export async function disconnectSoundCloudAction(): Promise<SoundCloudActionState> {
  const { user, membership } = await requireMember();
  const result = await disconnectSoundCloud(membership.workspaceId, user.id);
  if (!result.ok) return { status: "error", error: "notConnected" };
  redirect(
    `/settings/profile?soundcloud=${result.endedAtSoundCloud ? "disconnected" : "not_ended"}#soundcloud`,
  );
}
