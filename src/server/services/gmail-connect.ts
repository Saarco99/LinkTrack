import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  authorizationUrl,
  codeChallengeOf,
  exchangeCode,
  revokeToken,
  type GoogleClient,
} from "@/server/channels/gmail-api";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import { disconnectGmailAccount, saveGmailAccount } from "@/server/repositories/channel-accounts";
import { gmailClient } from "./email-adapters";

const log = logger.child({ component: "gmail-connect" });

/** Google sends the artist back here. Register `<APP_URL>` + this in Google Cloud. */
export const GMAIL_CALLBACK_PATH = "/api/email/gmail/callback";
/** Holds the state and PKCE verifier between the button and Google's redirect. */
export const GMAIL_STATE_COOKIE = "linktrack_gmail_connect";
export const GMAIL_STATE_MAX_AGE_SECONDS = 10 * 60;

/**
 * "Connect Gmail" shows only with GMAIL_CONNECT_ENABLED=true and both Google
 * client values set (docs/DEPLOY.md, section 5a).
 */
export function gmailConnectEnabled(): boolean {
  return env().GMAIL_CONNECT_ENABLED && gmailClient() !== null;
}

export function gmailRedirectUri(appUrl: string = env().APP_URL): string {
  return new URL(GMAIL_CALLBACK_PATH, appUrl).toString();
}

const pendingSchema = z.object({
  state: z.string().min(43),
  verifier: z.string().min(43).max(128),
  workspaceId: z.uuid(),
  userId: z.string().min(1),
  fromName: z.string().min(1).max(100),
  startedAt: z.number(),
});
type PendingConnect = z.infer<typeof pendingSchema>;

export interface ConnectStart {
  /** Google's consent page. */
  url: string;
  /** The encrypted cookie value: state, verifier and who asked. */
  cookie: string;
}

/**
 * Starts "Connect Gmail": a fresh `state` (against forged returns) and PKCE
 * verifier, kept encrypted in a short-lived cookie bound to this member.
 */
export function beginGmailConnect(
  client: Pick<GoogleClient, "clientId" | "endpoints">,
  request: { workspaceId: string; userId: string; fromName: string; redirectUri: string },
  now: Date = new Date(),
): ConnectStart {
  const pending: PendingConnect = {
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(48).toString("base64url"),
    workspaceId: request.workspaceId,
    userId: request.userId,
    fromName: request.fromName,
    startedAt: now.getTime(),
  };
  return {
    url: authorizationUrl(client, {
      redirectUri: request.redirectUri,
      state: pending.state,
      codeChallenge: codeChallengeOf(pending.verifier),
    }),
    cookie: encrypt("oauth-state", JSON.stringify(pending)),
  };
}

/** What the settings page says after Google sent the artist back. */
export type GmailConnectError =
  | "off"
  | "cancelled"
  | "expired"
  | "mismatch"
  | "scope_missing"
  | "no_refresh_token"
  | "email_unconfirmed"
  | "failed";

export type GmailConnectResult = { ok: true } | { ok: false; error: GmailConnectError };

function readPending(cookie: string | undefined): PendingConnect | null {
  if (!cookie) return null;
  try {
    const parsed = pendingSchema.safeParse(JSON.parse(decrypt("oauth-state", cookie)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Finishes "Connect Gmail" on Google's redirect: checks the state against the
 * cookie and the signed-in member, trades the code (with the PKCE verifier)
 * for a refresh token, and stores it encrypted. Logs codes only.
 */
export async function finishGmailConnect(
  client: GoogleClient,
  request: {
    query: URLSearchParams;
    cookie: string | undefined;
    member: { workspaceId: string; userId: string };
    redirectUri: string;
  },
  now: Date = new Date(),
): Promise<GmailConnectResult> {
  const pending = readPending(request.cookie);
  if (
    pending === null ||
    now.getTime() - pending.startedAt > GMAIL_STATE_MAX_AGE_SECONDS * 1000 ||
    now.getTime() < pending.startedAt
  ) {
    return { ok: false, error: "expired" };
  }
  if (
    pending.workspaceId !== request.member.workspaceId ||
    pending.userId !== request.member.userId ||
    !sameState(request.query.get("state") ?? "", pending.state)
  ) {
    log.warn("gmail connect refused: state does not match");
    return { ok: false, error: "mismatch" };
  }
  const googleError = request.query.get("error");
  if (googleError !== null) {
    return { ok: false, error: googleError === "access_denied" ? "cancelled" : "failed" };
  }
  const code = request.query.get("code");
  if (!code) return { ok: false, error: "failed" };

  const exchanged = await exchangeCode(
    client,
    { code, codeVerifier: pending.verifier, redirectUri: request.redirectUri },
    now,
  );
  if (!exchanged.ok) {
    log.warn("gmail connect failed", { reason: exchanged.error });
    return { ok: false, error: exchanged.error };
  }
  const saved = await saveGmailAccount(
    pending.workspaceId,
    pending.userId,
    {
      fromName: pending.fromName,
      fromEmail: exchanged.email,
      refreshToken: exchanged.refreshToken,
    },
    now,
  );
  if (!saved.ok) return { ok: false, error: "failed" };
  if (saved.replacedGmailToken) await revokeToken(client, saved.replacedGmailToken);
  log.info("gmail connected", { created: saved.created });
  return { ok: true };
}

export type GmailDisconnectResult =
  { ok: true; revokedAtGoogle: boolean } | { ok: false; error: "no_gmail" };

/**
 * "Disconnect": deletes the stored grant first, so LinkTrack can no longer
 * send even if Google cannot be reached, then asks Google to revoke it.
 */
export async function disconnectGmail(
  workspaceId: string,
  actorUserId: string,
  client: GoogleClient | null = gmailClient(),
): Promise<GmailDisconnectResult> {
  const removed = await disconnectGmailAccount(workspaceId, actorUserId);
  if (!removed.ok) return removed;
  const revokedAtGoogle =
    removed.refreshToken === null
      ? true
      : client !== null && (await revokeToken(client, removed.refreshToken));
  log.info("gmail disconnected", { revokedAtGoogle });
  return { ok: true, revokedAtGoogle };
}

/** Revokes a grant an app-password setup just replaced. Best effort. */
export async function revokeReplacedGmail(token: string | undefined): Promise<void> {
  const client = gmailClient();
  if (!token || client === null) return;
  const revoked = await revokeToken(client, token);
  log.info("replaced gmail grant revoked", { revoked });
}
