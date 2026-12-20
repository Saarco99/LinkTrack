import { createHash } from "node:crypto";
import { z } from "zod";
import { bounceReasonOf } from "@/server/domain/bounces";
import type { SendFailureOutcome } from "./mail-failures";

/**
 * Send only: Google calls it a sensitive scope, not a restricted one, and it
 * cannot read a single email (docs/PROJECT_CONTEXT.md §3.3). Never ask for
 * `https://mail.google.com/` or a read scope.
 */
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/**
 * `openid email` only tell LinkTrack which address was connected, so the From
 * line matches the account Gmail sends from. They are basic sign-in scopes,
 * the same ones "Continue with Google" already uses, and give no access to mail.
 */
export const GMAIL_CONNECT_SCOPES = ["openid", "email", GMAIL_SEND_SCOPE] as const;

export interface GoogleEndpoints {
  authorize: string;
  token: string;
  revoke: string;
  send: string;
}

const GOOGLE: GoogleEndpoints = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  send: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
};

/** Google's addresses, or a fake Google on this machine for tests. */
export function googleEndpoints(fakeBase?: string): GoogleEndpoints {
  if (!fakeBase) return GOOGLE;
  const base = fakeBase.replace(/\/+$/, "");
  return {
    authorize: `${base}/o/oauth2/v2/auth`,
    token: `${base}/token`,
    revoke: `${base}/revoke`,
    send: `${base}/gmail/v1/users/me/messages/send`,
  };
}

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
  endpoints: GoogleEndpoints;
  fetch: typeof fetch;
}

/** PKCE S256 (RFC 7636): the challenge sent to Google for a verifier kept here. */
export function codeChallengeOf(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** The Google consent page for "Connect Gmail". */
export function authorizationUrl(
  client: Pick<GoogleClient, "clientId" | "endpoints">,
  request: { redirectUri: string; state: string; codeChallenge: string },
): string {
  const url = new URL(client.endpoints.authorize);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: request.redirectUri,
    response_type: "code",
    scope: GMAIL_CONNECT_SCOPES.join(" "),
    // A refresh token, so sending keeps working while the artist is away.
    access_type: "offline",
    // "consent" makes Google issue a refresh token again on a reconnect;
    // "select_account" lets the artist pick the right Gmail.
    prompt: "select_account consent",
    state: request.state,
    code_challenge: request.codeChallenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

const TIMEOUT_MS = 15_000;

function form(values: Record<string, string>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  };
}

async function jsonOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  id_token: z.string().optional(),
});

const idTokenSchema = z.object({
  iss: z.enum(["accounts.google.com", "https://accounts.google.com"]),
  aud: z.string(),
  exp: z.number(),
  email: z.string().max(320),
  email_verified: z.literal(true),
});

/**
 * The address in an ID token that came straight from Google's token endpoint
 * over TLS. OpenID Connect Core §3.1.3.7 lets a client trust the TLS
 * connection instead of checking the signature in that case; the issuer,
 * audience and expiry are still checked.
 */
export function emailOfIdToken(idToken: string, clientId: string, now: Date): string | null {
  const payload = idToken.split(".")[1];
  if (!payload) return null;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = idTokenSchema.safeParse(json);
  if (!parsed.success) return null;
  if (parsed.data.aud !== clientId || parsed.data.exp * 1000 <= now.getTime()) return null;
  return parsed.data.email;
}

export type CodeExchange =
  | { ok: true; refreshToken: string; email: string }
  /**
   * `scope_missing`: the artist unticked "Send email on your behalf" on
   * Google's page. `no_refresh_token`: Google gave no lasting access.
   * `email_unconfirmed`: no confirmed address came back.
   */
  | { ok: false; error: "scope_missing" | "no_refresh_token" | "email_unconfirmed" | "failed" };

/** Trades the one-time code from Google's redirect for a refresh token. */
export async function exchangeCode(
  client: GoogleClient,
  request: { code: string; codeVerifier: string; redirectUri: string },
  now: Date = new Date(),
): Promise<CodeExchange> {
  let response: Response;
  try {
    response = await client.fetch(
      client.endpoints.token,
      form({
        grant_type: "authorization_code",
        code: request.code,
        code_verifier: request.codeVerifier,
        redirect_uri: request.redirectUri,
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }),
    );
  } catch {
    return { ok: false, error: "failed" };
  }
  if (!response.ok) return { ok: false, error: "failed" };
  const parsed = tokenResponseSchema.safeParse(await jsonOf(response));
  if (!parsed.success) return { ok: false, error: "failed" };
  const tokens = parsed.data;
  const granted = (tokens.scope ?? "").split(" ");
  const email = tokens.id_token ? emailOfIdToken(tokens.id_token, client.clientId, now) : null;
  const problem = !granted.includes(GMAIL_SEND_SCOPE)
    ? "scope_missing"
    : email === null
      ? "email_unconfirmed"
      : !tokens.refresh_token
        ? "no_refresh_token"
        : null;
  if (problem !== null || !tokens.refresh_token || email === null) {
    // Nothing is kept, so nothing should stay granted at Google either.
    await revokeToken(client, tokens.refresh_token ?? tokens.access_token);
    return { ok: false, error: problem ?? "failed" };
  }
  return { ok: true, refreshToken: tokens.refresh_token, email };
}

export type TokenRefresh =
  | { ok: true; accessToken: string; expiresAt: Date }
  /**
   * `revoked`: Google no longer accepts the refresh token (the artist removed
   * access, changed the password, or a Testing app's 7 days ran out).
   * `refused`: Google refused the request itself (a wrong client ID or secret).
   * `unavailable`: Google could not be reached; try again later.
   */
  | { ok: false; error: "revoked" | "refused" | "unavailable" };

export interface RetryOptions {
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

const REFRESH_RETRY_DELAYS_MS = [500, 2_000];
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A fresh access token for a refresh token. A network failure, a 5xx or a 429
 * is tried again twice with a short backoff; a refusal is final.
 */
export async function refreshAccessToken(
  client: GoogleClient,
  refreshToken: string,
  options: RetryOptions = {},
): Promise<TokenRefresh> {
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? wait;
  for (let attempt = 0; ; attempt++) {
    const result = await refreshOnce(client, refreshToken, now);
    if (result !== "retry") return result;
    const delay = REFRESH_RETRY_DELAYS_MS[attempt];
    if (delay === undefined) return { ok: false, error: "unavailable" };
    await sleep(delay);
  }
}

const tokenErrorSchema = z.object({ error: z.string() });

async function refreshOnce(
  client: GoogleClient,
  refreshToken: string,
  now: () => Date,
): Promise<TokenRefresh | "retry"> {
  let response: Response;
  try {
    response = await client.fetch(
      client.endpoints.token,
      form({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }),
    );
  } catch {
    return "retry";
  }
  if (response.status === 429 || response.status >= 500) return "retry";
  const body = await jsonOf(response);
  if (!response.ok) {
    const error = tokenErrorSchema.safeParse(body);
    return { ok: false, error: error.data?.error === "invalid_grant" ? "revoked" : "refused" };
  }
  const parsed = tokenResponseSchema.safeParse(body);
  if (!parsed.success) return "retry";
  return {
    ok: true,
    accessToken: parsed.data.access_token,
    expiresAt: new Date(now().getTime() + parsed.data.expires_in * 1000),
  };
}

/**
 * Asks Google to forget a token: the refresh token, and with it every access
 * token it issued. True when Google confirmed, or said the token was already
 * invalid.
 */
export async function revokeToken(client: GoogleClient, token: string): Promise<boolean> {
  try {
    const response = await client.fetch(client.endpoints.revoke, form({ token }));
    return response.ok || response.status === 400;
  } catch {
    return false;
  }
}

export type GmailSendResult =
  | { kind: "sent" }
  | { kind: "http"; status: number; body: unknown }
  /** `maybe`: the request may have reached Gmail before the connection broke. */
  | { kind: "network"; reached: "no" | "maybe"; timedOut: boolean };

// Failures that happen before the request is written: nothing reached Gmail.
const BEFORE_CONNECT = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_FAIL",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENETDOWN",
  "EADDRNOTAVAIL",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function causeCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === "string" ? cause.code : undefined;
}

/** users.messages.send with a ready-made RFC 2822 message. */
export async function sendRawMessage(
  client: Pick<GoogleClient, "endpoints" | "fetch">,
  accessToken: string,
  raw: Buffer,
): Promise<GmailSendResult> {
  let response: Response;
  try {
    response = await client.fetch(client.endpoints.send, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw: raw.toString("base64url") }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    const code = causeCode(error);
    return {
      kind: "network",
      reached: !timedOut && code !== undefined && BEFORE_CONNECT.has(code) ? "no" : "maybe",
      timedOut,
    };
  }
  if (response.ok) {
    // The body holds Gmail's own ids, which LinkTrack does not need.
    await response.body?.cancel();
    return { kind: "sent" };
  }
  return { kind: "http", status: response.status, body: await jsonOf(response) };
}

const gmailErrorSchema = z.object({
  error: z.object({
    message: z.string().optional(),
    status: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

const RATE_LIMIT_REASONS = new Set([
  "userRateLimitExceeded",
  "rateLimitExceeded",
  "dailyLimitExceeded",
]);

// The two ways Gmail says the recipient's address is the problem. Anything
// broader would block a contact because of a fault in the request itself.
const RECIPIENT_REFUSED = /^(invalid to header|recipient address required)\b/i;

/**
 * Sorts a refused users.messages.send for the message state machine, from
 * Google's error guide (checked 2026-12-20,
 * developers.google.com/workspace/gmail/api/guides/handle-errors). Codes only
 * leave this function: Google's text can quote the recipient's address.
 *
 * - 401: the access was withdrawn → the artist connects Gmail again.
 * - 403 `domainPolicy`: a Google Workspace admin blocks the app.
 * - 403 `insufficientPermissions`: the send permission is gone.
 * - 403 usage limits and 429: Gmail's sending limits. Not a bounce: wait.
 * - 400: Gmail refused the message as written; a bad recipient address is
 *   recorded as a bounce, like an SMTP 5.1.X refusal.
 * - 503: Gmail did not take the message; try again. 500, 502 and 504 may
 *   come after Gmail took it, so they are never sent again on their own.
 */
export function classifyGmailSendError(status: number, body: unknown): SendFailureOutcome {
  const parsed = gmailErrorSchema.safeParse(body);
  const reason = parsed.data?.error.errors?.[0]?.reason;
  const text = parsed.data?.error.message ?? "";
  if (status === 401) return { kind: "not_delivered", code: "access_revoked", replyCode: status };
  if (
    status === 429 ||
    (status === 403 && reason !== undefined && RATE_LIMIT_REASONS.has(reason))
  ) {
    return { kind: "temporary", code: "rate_limited", replyCode: status };
  }
  if (status === 403) {
    return {
      kind: "not_delivered",
      code: reason === "domainPolicy" ? "sender_refused" : "access_revoked",
      replyCode: status,
    };
  }
  if (status === 400) {
    if (RECIPIENT_REFUSED.test(text)) {
      // Google's text helps sort the bounce, and is dropped right after.
      const bounce = { reason: bounceReasonOf(null, text), status: null };
      return { kind: "rejected", code: "recipient_refused", replyCode: status, bounce };
    }
    return { kind: "rejected", code: "invalid_message", replyCode: status };
  }
  if (status === 503) return { kind: "temporary", code: "unreachable", replyCode: status };
  if (status >= 500) return { kind: "unknown", code: "unexpected", replyCode: status };
  return { kind: "rejected", code: "unexpected", replyCode: status };
}
