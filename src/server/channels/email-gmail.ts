import { createHash } from "node:crypto";
import { composeEmail, messageIdHeader, outgoingMessageSchema } from "./email-smtp";
import {
  classifyGmailSendError,
  refreshAccessToken,
  sendRawMessage,
  type GoogleClient,
  type RetryOptions,
} from "./gmail-api";
import type { ConnectionCheck } from "./mail-failures";
import type { AutomaticChannelAdapter, OutgoingMessage, SendOutcome } from "./types";

/** A connected Gmail, its refresh token decrypted. Server-side only. */
export interface GmailAccount {
  id: string;
  fromName: string;
  fromEmail: string;
  /** Null after "Disconnect": there is nothing to send with. */
  refreshToken: string | null;
}

/**
 * Access tokens live an hour; keeping one in memory saves a token request per
 * email. Keyed by account and a hash of the refresh token, so connecting
 * again never reuses an access token of the old grant. Never persisted.
 */
export class AccessTokenCache {
  private readonly tokens = new Map<string, { accessToken: string; expiresAt: Date }>();

  private key(accountId: string, refreshToken: string): string {
    const grant = createHash("sha256").update(refreshToken).digest("base64url").slice(0, 16);
    return `${accountId}:${grant}`;
  }

  get(accountId: string, refreshToken: string, now: Date): string | null {
    const entry = this.tokens.get(this.key(accountId, refreshToken));
    // A minute of margin, so a token never expires on the way to Gmail.
    if (!entry || entry.expiresAt.getTime() - 60_000 <= now.getTime()) return null;
    return entry.accessToken;
  }

  set(accountId: string, refreshToken: string, accessToken: string, expiresAt: Date): void {
    this.tokens.set(this.key(accountId, refreshToken), { accessToken, expiresAt });
  }

  drop(accountId: string, refreshToken: string): void {
    this.tokens.delete(this.key(accountId, refreshToken));
  }
}

/** One cache per process: the web app's test emails and the worker's sends. */
export const sharedAccessTokens = new AccessTokenCache();

export interface GmailAdapterDeps extends RetryOptions {
  client: GoogleClient;
  tokens?: AccessTokenCache;
}

type AccessToken = { ok: true; token: string } | { ok: false; outcome: SendOutcome };

/**
 * Sends through the Gmail API (users.messages.send) with only the
 * `gmail.send` scope (CLAUDE.md §4). The message is built by the same
 * function as the SMTP path: same headers, plain text, Message-ID, opt-out
 * line and List-Unsubscribe headers. Pacing, daily cap, idempotency and the
 * state machine stay with the caller, exactly as for SMTP.
 *
 * Never logs: the caller logs the outcome, which holds codes only.
 */
export class EmailGmailAdapter implements AutomaticChannelAdapter {
  readonly channel = "email" as const;
  readonly mode = "automatic" as const;
  private readonly tokens: AccessTokenCache;

  constructor(
    private readonly account: GmailAccount,
    private readonly deps: GmailAdapterDeps,
  ) {
    this.tokens = deps.tokens ?? sharedAccessTokens;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async accessToken(refreshToken: string): Promise<AccessToken> {
    const cached = this.tokens.get(this.account.id, refreshToken, this.now());
    if (cached) return { ok: true, token: cached };
    const refreshed = await refreshAccessToken(this.deps.client, refreshToken, this.deps);
    if (refreshed.ok) {
      this.tokens.set(this.account.id, refreshToken, refreshed.accessToken, refreshed.expiresAt);
      return { ok: true, token: refreshed.accessToken };
    }
    // Nothing reached Gmail, so each of these is safe to send again later.
    const code =
      refreshed.error === "revoked"
        ? "access_revoked"
        : refreshed.error === "refused"
          ? "auth_failed"
          : "unreachable";
    return { ok: false, outcome: { kind: "not_delivered", code } };
  }

  async send(message: OutgoingMessage): Promise<SendOutcome> {
    const refreshToken = this.account.refreshToken;
    if (refreshToken === null) return { kind: "not_delivered", code: "access_revoked" };
    const parsed = outgoingMessageSchema.safeParse(message);
    if (!parsed.success) return { kind: "rejected", code: "invalid_message" };
    let raw: Buffer;
    try {
      raw = await composeEmail(this.account, parsed.data);
    } catch {
      return { kind: "rejected", code: "invalid_message" };
    }

    // A cached access token may have been withdrawn since: a 401 is answered
    // before Gmail takes the message, so one more try with a fresh token is safe.
    for (let attempt = 0; attempt < 2; attempt++) {
      const access = await this.accessToken(refreshToken);
      if (!access.ok) return access.outcome;
      const result = await sendRawMessage(this.deps.client, access.token, raw);
      if (result.kind === "sent") {
        return {
          kind: "sent",
          providerMessageId: messageIdHeader(message.messageId, this.account.fromEmail),
        };
      }
      if (result.kind === "network") {
        return {
          kind: result.reached === "no" ? "not_delivered" : "unknown",
          code: result.timedOut
            ? "timeout"
            : result.reached === "no"
              ? "unreachable"
              : "connection_lost",
        };
      }
      if (result.status === 401 && attempt === 0) {
        this.tokens.drop(this.account.id, refreshToken);
        continue;
      }
      return classifyGmailSendError(result.status, result.body);
    }
    return { kind: "not_delivered", code: "access_revoked" };
  }
}

/** Whether Google still lets LinkTrack send for this account, without sending anything. */
export async function checkGmailAccess(
  account: GmailAccount,
  deps: GmailAdapterDeps,
): Promise<ConnectionCheck> {
  if (account.refreshToken === null) return "auth_failed";
  const refreshed = await refreshAccessToken(deps.client, account.refreshToken, deps);
  if (refreshed.ok) {
    (deps.tokens ?? sharedAccessTokens).set(
      account.id,
      account.refreshToken,
      refreshed.accessToken,
      refreshed.expiresAt,
    );
    return "ok";
  }
  return refreshed.error === "unavailable" ? "unreachable" : "auth_failed";
}
