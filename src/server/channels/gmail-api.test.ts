import { describe, expect, it } from "vitest";
import {
  authorizationUrl,
  classifyGmailSendError,
  codeChallengeOf,
  emailOfIdToken,
  exchangeCode,
  GMAIL_SEND_SCOPE,
  googleEndpoints,
  refreshAccessToken,
  revokeToken,
  sendRawMessage,
  type GoogleClient,
} from "./gmail-api";

// No real Google calls, ever: every request goes to a recording fake.
// Fictional people and example.com addresses only (CLAUDE.md §9).

const CLIENT_ID = "client-id.apps.googleusercontent.example";
const now = new Date("2026-12-20T10:00:00Z");

interface Call {
  url: string;
  init: RequestInit | undefined;
}

type Answer = Response | Error;

function fakeGoogle(answers: Answer[]) {
  const calls: Call[] = [];
  const client: GoogleClient = {
    clientId: CLIENT_ID,
    clientSecret: "client-secret",
    endpoints: googleEndpoints("http://localhost:3999"),
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      const answer = answers.shift();
      if (!answer) throw new Error("no answer left");
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const formOf = (index: number) =>
    Object.fromEntries(new URLSearchParams(String(calls[index]?.init?.body ?? "")));
  return { client, calls, formOf };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part({
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    exp: now.getTime() / 1000 + 3600,
    email: "nova@example.com",
    email_verified: true,
    ...claims,
  })}.signature`;
}

const grant = (overrides: Record<string, unknown> = {}) => ({
  access_token: "access-1",
  expires_in: 3599,
  refresh_token: "refresh-1",
  scope: `openid ${GMAIL_SEND_SCOPE} https://www.googleapis.com/auth/userinfo.email`,
  id_token: idToken({}),
  token_type: "Bearer",
  ...overrides,
});

describe("googleEndpoints", () => {
  it("uses Google's addresses unless a fake Google is given", () => {
    expect(googleEndpoints().send).toBe(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    );
    expect(googleEndpoints("http://localhost:3999/").token).toBe("http://localhost:3999/token");
  });
});

describe("authorizationUrl", () => {
  it("asks only for sending, offline, with PKCE and the state", () => {
    const url = new URL(
      authorizationUrl(
        { clientId: CLIENT_ID, endpoints: googleEndpoints() },
        {
          redirectUri: "https://promo.example.com/api/email/gmail/callback",
          state: "state-1",
          codeChallenge: "challenge-1",
        },
      ),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const params = Object.fromEntries(url.searchParams);
    expect(params).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: "https://promo.example.com/api/email/gmail/callback",
      response_type: "code",
      scope: `openid email ${GMAIL_SEND_SCOPE}`,
      access_type: "offline",
      prompt: "select_account consent",
      state: "state-1",
      code_challenge: "challenge-1",
      code_challenge_method: "S256",
    });
    expect(params.scope).not.toContain("mail.google.com");
    expect(params.scope).not.toContain("readonly");
  });
});

describe("codeChallengeOf", () => {
  it("matches the S256 example of RFC 7636 appendix B", () => {
    expect(codeChallengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
});

describe("emailOfIdToken", () => {
  it("reads a confirmed address for this client", () => {
    expect(emailOfIdToken(idToken({}), CLIENT_ID, now)).toBe("nova@example.com");
  });

  it("refuses another client, an expired token, an unconfirmed address and garbage", () => {
    expect(emailOfIdToken(idToken({ aud: "other" }), CLIENT_ID, now)).toBeNull();
    expect(emailOfIdToken(idToken({ exp: now.getTime() / 1000 - 1 }), CLIENT_ID, now)).toBeNull();
    expect(emailOfIdToken(idToken({ email_verified: false }), CLIENT_ID, now)).toBeNull();
    expect(emailOfIdToken(idToken({ iss: "https://evil.example.com" }), CLIENT_ID, now)).toBeNull();
    expect(emailOfIdToken("not-a-token", CLIENT_ID, now)).toBeNull();
  });
});

describe("exchangeCode", () => {
  const request = {
    code: "code-1",
    codeVerifier: "verifier-1",
    redirectUri: "https://promo.example.com/api/email/gmail/callback",
  };

  it("trades the code and verifier for a refresh token and the address", async () => {
    const google = fakeGoogle([json(200, grant())]);
    expect(await exchangeCode(google.client, request, now)).toEqual({
      ok: true,
      refreshToken: "refresh-1",
      email: "nova@example.com",
    });
    expect(google.calls[0]?.url).toBe("http://localhost:3999/token");
    expect(google.formOf(0)).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "verifier-1",
      redirect_uri: request.redirectUri,
      client_id: CLIENT_ID,
      client_secret: "client-secret",
    });
  });

  it("revokes what it got when the send permission was unticked", async () => {
    const google = fakeGoogle([json(200, grant({ scope: "openid email" })), json(200, {})]);
    expect(await exchangeCode(google.client, request, now)).toEqual({
      ok: false,
      error: "scope_missing",
    });
    expect(google.calls[1]?.url).toBe("http://localhost:3999/revoke");
    expect(google.formOf(1)).toEqual({ token: "refresh-1" });
  });

  it("refuses a grant without lasting access or a confirmed address", async () => {
    const noRefresh = fakeGoogle([json(200, grant({ refresh_token: undefined })), json(200, {})]);
    expect(await exchangeCode(noRefresh.client, request, now)).toEqual({
      ok: false,
      error: "no_refresh_token",
    });
    expect(noRefresh.formOf(1)).toEqual({ token: "access-1" });
    const unconfirmed = fakeGoogle([
      json(200, grant({ id_token: idToken({ email_verified: false }) })),
      json(200, {}),
    ]);
    expect(await exchangeCode(unconfirmed.client, request, now)).toEqual({
      ok: false,
      error: "email_unconfirmed",
    });
  });

  it("fails on a refused code or an unreachable Google", async () => {
    const refused = fakeGoogle([json(400, { error: "invalid_grant" })]);
    expect(await exchangeCode(refused.client, request, now)).toEqual({
      ok: false,
      error: "failed",
    });
    const down = fakeGoogle([new TypeError("fetch failed")]);
    expect(await exchangeCode(down.client, request, now)).toEqual({ ok: false, error: "failed" });
  });
});

describe("refreshAccessToken", () => {
  const noSleep = { now: () => now, sleep: async () => undefined };

  it("returns a fresh access token and when it expires", async () => {
    const google = fakeGoogle([json(200, { access_token: "access-2", expires_in: 3600 })]);
    expect(await refreshAccessToken(google.client, "refresh-1", noSleep)).toEqual({
      ok: true,
      accessToken: "access-2",
      expiresAt: new Date(now.getTime() + 3_600_000),
    });
    expect(google.formOf(0)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "refresh-1",
      client_id: CLIENT_ID,
      client_secret: "client-secret",
    });
  });

  it("knows a revoked or expired grant from a refused client", async () => {
    const revoked = fakeGoogle([json(400, { error: "invalid_grant" })]);
    expect(await refreshAccessToken(revoked.client, "refresh-1", noSleep)).toEqual({
      ok: false,
      error: "revoked",
    });
    const refused = fakeGoogle([json(401, { error: "invalid_client" })]);
    expect(await refreshAccessToken(refused.client, "refresh-1", noSleep)).toEqual({
      ok: false,
      error: "refused",
    });
  });

  it("tries again after a network failure or a 5xx, with a backoff", async () => {
    const waits: number[] = [];
    const google = fakeGoogle([
      new TypeError("fetch failed"),
      json(503, {}),
      json(200, { access_token: "access-3", expires_in: 3600 }),
    ]);
    const result = await refreshAccessToken(google.client, "refresh-1", {
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(result).toMatchObject({ ok: true, accessToken: "access-3" });
    expect(waits).toEqual([500, 2_000]);
  });

  it("gives up after three tries", async () => {
    const google = fakeGoogle([json(500, {}), json(500, {}), json(429, {})]);
    expect(await refreshAccessToken(google.client, "refresh-1", noSleep)).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(google.calls).toHaveLength(3);
  });
});

describe("revokeToken", () => {
  it("counts an already invalid token as revoked, and a failure as not", async () => {
    expect(await revokeToken(fakeGoogle([json(200, {})]).client, "refresh-1")).toBe(true);
    expect(await revokeToken(fakeGoogle([json(400, {})]).client, "refresh-1")).toBe(true);
    expect(await revokeToken(fakeGoogle([json(503, {})]).client, "refresh-1")).toBe(false);
    expect(await revokeToken(fakeGoogle([new TypeError("fetch failed")]).client, "x")).toBe(false);
  });
});

describe("sendRawMessage", () => {
  it("posts the message as base64url with the access token", async () => {
    const google = fakeGoogle([json(200, { id: "18c", threadId: "18c" })]);
    const raw = Buffer.from("Subject: hi\r\n\r\n??>>");
    expect(await sendRawMessage(google.client, "access-1", raw)).toEqual({ kind: "sent" });
    const call = google.calls[0];
    expect(call?.url).toBe("http://localhost:3999/gmail/v1/users/me/messages/send");
    expect(new Headers(call?.init?.headers).get("Authorization")).toBe("Bearer access-1");
    const body = JSON.parse(String(call?.init?.body)) as { raw: string };
    expect(body.raw).toBe(raw.toString("base64url"));
    expect(Buffer.from(body.raw, "base64url").equals(raw)).toBe(true);
  });

  it("knows a connection that never opened from one that broke", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), {
      cause: { code: "ECONNREFUSED" },
    });
    const reset = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    const send = (error: Error) =>
      sendRawMessage(fakeGoogle([error]).client, "access-1", Buffer.from("x"));
    expect(await send(refused)).toEqual({ kind: "network", reached: "no", timedOut: false });
    expect(await send(reset)).toEqual({ kind: "network", reached: "maybe", timedOut: false });
    expect(await send(new DOMException("timed out", "TimeoutError"))).toEqual({
      kind: "network",
      reached: "maybe",
      timedOut: true,
    });
  });

  it("returns a refusal with its status and body", async () => {
    const google = fakeGoogle([json(429, { error: { code: 429 } })]);
    expect(await sendRawMessage(google.client, "access-1", Buffer.from("x"))).toEqual({
      kind: "http",
      status: 429,
      body: { error: { code: 429 } },
    });
  });
});

describe("classifyGmailSendError", () => {
  const error = (code: number, reason?: string, message = "") => ({
    error: { code, message, errors: reason ? [{ domain: "global", reason, message }] : [] },
  });

  it("pauses the account when the access was withdrawn", () => {
    expect(classifyGmailSendError(401, error(401, "authError", "Invalid Credentials"))).toEqual({
      kind: "not_delivered",
      code: "access_revoked",
      replyCode: 401,
    });
    expect(classifyGmailSendError(403, error(403, "insufficientPermissions"))).toMatchObject({
      kind: "not_delivered",
      code: "access_revoked",
    });
  });

  it("names a Google Workspace admin's block as a sender problem", () => {
    expect(classifyGmailSendError(403, error(403, "domainPolicy"))).toMatchObject({
      kind: "not_delivered",
      code: "sender_refused",
    });
  });

  it("waits on sending limits and never calls them a bounce", () => {
    for (const [status, reason] of [
      [429, undefined],
      [403, "userRateLimitExceeded"],
      [403, "rateLimitExceeded"],
      [403, "dailyLimitExceeded"],
    ] as const) {
      const outcome = classifyGmailSendError(status, error(status, reason));
      expect(outcome).toEqual({ kind: "temporary", code: "rate_limited", replyCode: status });
    }
  });

  it("records a refused recipient as a bounce, without Google's text", () => {
    const outcome = classifyGmailSendError(
      400,
      error(400, "invalidArgument", "Invalid To header: avery@example.com"),
    );
    expect(outcome).toEqual({
      kind: "rejected",
      code: "recipient_refused",
      replyCode: 400,
      bounce: { reason: "other", status: null },
    });
    expect(JSON.stringify(outcome)).not.toContain("avery");
    expect(
      classifyGmailSendError(400, error(400, "invalidArgument", "Recipient address required")),
    ).toMatchObject({ code: "recipient_refused", bounce: { reason: "other" } });
  });

  it("never blames the recipient for a problem with the request itself", () => {
    for (const message of [
      "Failed to decode the raw message",
      "Message too large to send",
      "Invalid Reply-To header",
      "Request contains an invalid argument: refer to the recipient limits",
    ]) {
      expect(classifyGmailSendError(400, error(400, "invalidArgument", message))).toEqual({
        kind: "rejected",
        code: "invalid_message",
        replyCode: 400,
      });
    }
  });

  it("fails other bad requests as unsendable", () => {
    expect(classifyGmailSendError(400, error(400, "badRequest", "Invalid raw"))).toEqual({
      kind: "rejected",
      code: "invalid_message",
      replyCode: 400,
    });
  });

  it("tries a 503 again and never resends after a 500, 502 or 504", () => {
    expect(classifyGmailSendError(503, null)).toEqual({
      kind: "temporary",
      code: "unreachable",
      replyCode: 503,
    });
    for (const status of [500, 502, 504]) {
      expect(classifyGmailSendError(status, "<html>")).toMatchObject({ kind: "unknown" });
    }
  });
});
