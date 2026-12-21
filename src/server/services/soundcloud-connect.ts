import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  disconnectAtSoundCloud,
  exchangeSoundCloudCode,
  meSchema,
  readSoundCloud,
  refreshSoundCloudTokens,
  soundCloudAuthorizationUrl,
  soundCloudEndpoints,
  type SoundCloudClient,
} from "@/server/channels/soundcloud-api";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { codeChallengeOf, sameState } from "@/server/crypto/oauth";
import { normalizeSoundCloudUrl } from "@/server/domain/contacts/normalize";
import {
  removeSoundCloudConnection,
  saveSoundCloudConnection,
} from "@/server/repositories/soundcloud";

const log = logger.child({ component: "soundcloud-connect" });

/** SoundCloud sends the artist back here. Register `<APP_URL>` + this as the app's redirect URI. */
export const SOUNDCLOUD_CALLBACK_PATH = "/api/soundcloud/callback";
export const SOUNDCLOUD_STATE_COOKIE = "linktrack_soundcloud_connect";
export const SOUNDCLOUD_STATE_MAX_AGE_SECONDS = 10 * 60;

/** The registered app, or null: then Connect SoundCloud is off. */
export function soundCloudClient(): SoundCloudClient | null {
  const config = env();
  if (!config.SOUNDCLOUD_CLIENT_ID || !config.SOUNDCLOUD_CLIENT_SECRET) return null;
  return {
    clientId: config.SOUNDCLOUD_CLIENT_ID,
    clientSecret: config.SOUNDCLOUD_CLIENT_SECRET,
    endpoints: soundCloudEndpoints(config.SOUNDCLOUD_FAKE_URL),
    fetch: (input, init) => fetch(input, init),
  };
}

export function soundCloudEnabled(): boolean {
  return soundCloudClient() !== null;
}

export function soundCloudRedirectUri(appUrl: string = env().APP_URL): string {
  return new URL(SOUNDCLOUD_CALLBACK_PATH, appUrl).toString();
}

const pendingSchema = z.object({
  state: z.string().min(43),
  verifier: z.string().min(43).max(128),
  workspaceId: z.uuid(),
  userId: z.string().min(1),
  startedAt: z.number(),
});
type PendingConnect = z.infer<typeof pendingSchema>;

/**
 * Starts "Connect SoundCloud": a fresh state and PKCE verifier, kept
 * encrypted in a short-lived cookie bound to this member.
 */
export function beginSoundCloudConnect(
  client: Pick<SoundCloudClient, "clientId" | "endpoints">,
  request: { workspaceId: string; userId: string; redirectUri: string },
  now: Date = new Date(),
): { url: string; cookie: string } {
  const pending: PendingConnect = {
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(48).toString("base64url"),
    workspaceId: request.workspaceId,
    userId: request.userId,
    startedAt: now.getTime(),
  };
  return {
    url: soundCloudAuthorizationUrl(client, {
      redirectUri: request.redirectUri,
      state: pending.state,
      codeChallenge: codeChallengeOf(pending.verifier),
    }),
    cookie: encrypt("oauth-state", JSON.stringify(pending)),
  };
}

export type SoundCloudConnectError = "off" | "cancelled" | "expired" | "mismatch" | "failed";
export type SoundCloudConnectResult =
  { ok: true; workspaceId: string } | { ok: false; error: SoundCloudConnectError };

function readPending(cookie: string | undefined): PendingConnect | null {
  if (!cookie) return null;
  try {
    const parsed = pendingSchema.safeParse(JSON.parse(decrypt("oauth-state", cookie)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Finishes "Connect SoundCloud" on SoundCloud's redirect: checks the state,
 * trades the code (with the PKCE verifier) for tokens, reads which account
 * this is, and stores the tokens encrypted. Its first check is queued for the
 * session that connected.
 */
export async function finishSoundCloudConnect(
  client: SoundCloudClient,
  request: {
    query: URLSearchParams;
    cookie: string | undefined;
    member: { workspaceId: string; userId: string; sessionId: string };
    redirectUri: string;
  },
  now: Date = new Date(),
): Promise<SoundCloudConnectResult> {
  const pending = readPending(request.cookie);
  if (
    pending === null ||
    now.getTime() - pending.startedAt > SOUNDCLOUD_STATE_MAX_AGE_SECONDS * 1000 ||
    now.getTime() < pending.startedAt
  ) {
    return { ok: false, error: "expired" };
  }
  if (
    pending.workspaceId !== request.member.workspaceId ||
    pending.userId !== request.member.userId ||
    !sameState(request.query.get("state") ?? "", pending.state)
  ) {
    log.warn("soundcloud connect refused: state does not match");
    return { ok: false, error: "mismatch" };
  }
  const providerError = request.query.get("error");
  if (providerError !== null) {
    return { ok: false, error: providerError === "access_denied" ? "cancelled" : "failed" };
  }
  const code = request.query.get("code");
  if (!code) return { ok: false, error: "failed" };

  const exchanged = await exchangeSoundCloudCode(
    client,
    { code, codeVerifier: pending.verifier, redirectUri: request.redirectUri },
    now,
  );
  if (!exchanged.ok) {
    log.warn("soundcloud connect failed", { reason: exchanged.error });
    return { ok: false, error: "failed" };
  }
  const { tokens } = exchanged;
  const answer = await readSoundCloud(client, tokens.accessToken, "/me");
  const me = answer.kind === "ok" ? meSchema.safeParse(answer.body) : null;
  const profile = me?.success ? normalizeSoundCloudUrl(me.data.permalink_url) : null;
  if (!me?.success || !profile?.ok) {
    // Nothing is kept, so nothing should stay granted at SoundCloud either.
    await disconnectAtSoundCloud(client, tokens.accessToken);
    log.warn("soundcloud connect failed", { reason: "profile_unreadable" });
    return { ok: false, error: "failed" };
  }
  await saveSoundCloudConnection(
    pending.workspaceId,
    { userId: pending.userId, sessionId: request.member.sessionId },
    { accountUrn: me.data.urn, username: me.data.username, profileUrl: profile.value, tokens },
    now,
  );
  log.info("soundcloud connected");
  return { ok: true, workspaceId: pending.workspaceId };
}

export type SoundCloudDisconnectResult =
  { ok: true; endedAtSoundCloud: boolean } | { ok: false; error: "not_connected" };

/**
 * "Disconnect": deletes the tokens and every result first, so LinkTrack can
 * no longer read anything even if SoundCloud cannot be reached, then asks
 * SoundCloud to end the access.
 */
export async function disconnectSoundCloud(
  workspaceId: string,
  actorUserId: string,
  client: SoundCloudClient | null = soundCloudClient(),
): Promise<SoundCloudDisconnectResult> {
  const removed = await removeSoundCloudConnection(workspaceId, actorUserId);
  if (removed === null) return { ok: false, error: "not_connected" };
  if (removed.tokens === null) return { ok: true, endedAtSoundCloud: true };
  if (client === null) return { ok: true, endedAtSoundCloud: false };
  let ended = (await disconnectAtSoundCloud(client, removed.tokens.accessToken)) === "ended";
  if (!ended) {
    // The access token may only have run out: a fresh one can still end the
    // access, and a refused refresh token means it has ended already.
    const fresh = await refreshSoundCloudTokens(client, removed.tokens.refreshToken);
    ended = fresh.ok
      ? (await disconnectAtSoundCloud(client, fresh.tokens.accessToken)) === "ended"
      : fresh.error === "revoked";
  }
  log.info("soundcloud disconnected", { endedAtSoundCloud: ended });
  return { ok: true, endedAtSoundCloud: ended };
}
