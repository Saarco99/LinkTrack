// A stand-in for Google's OAuth and Gmail endpoints, so no test ever talks to
// Google. It checks what the real ones check that matters here: client ID and
// secret, the PKCE verifier against the challenge, refresh tokens that were
// issued and not revoked, and a Bearer token on every send.
import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export const FAKE_GOOGLE_CLIENT_ID = "fake-client.apps.googleusercontent.example";
export const FAKE_GOOGLE_CLIENT_SECRET = "fake-client-secret";
const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export interface FakeGoogleOptions {
  /** The address the consent page "signs in" as. */
  email: string;
  /** "deny": the person clicks Cancel on the consent page. */
  consent: "allow" | "deny";
  /** Untick the send box: Google then grants only openid and email. */
  grantSend: boolean;
  /** Answer the next sends with this status and body instead of accepting them. */
  sendFailures: { status: number; body: unknown }[];
  /** Answer revoke requests with a 503, as when Google is down. */
  revokeFails: boolean;
}

export interface FakeGoogle {
  url: string;
  options: FakeGoogleOptions;
  /** Every message Gmail "sent", decoded. */
  sent: { raw: string; accessToken: string }[];
  revoked: string[];
  refreshTokens: string[];
  /** The parameters of the last consent page visit. */
  lastConsent: URLSearchParams | null;
  /** Makes Google forget a grant, as when the artist removes access. */
  revoke(refreshToken: string): void;
  close(): Promise<void>;
}

function idToken(email: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({
    iss: "https://accounts.google.com",
    aud: FAKE_GOOGLE_CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    email,
    email_verified: true,
  })}.fake`;
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

export async function startFakeGoogle(
  port = 0,
  initial: Partial<FakeGoogleOptions> = {},
): Promise<FakeGoogle> {
  const options: FakeGoogleOptions = {
    email: "nova@example.com",
    consent: "allow",
    grantSend: true,
    sendFailures: [],
    revokeFails: false,
    ...initial,
  };
  const codes = new Map<string, { challenge: string; email: string; grantSend: boolean }>();
  const grants = new Map<string, string>();
  const accessTokens = new Map<string, string>();
  const revoked = new Set<string>();
  const fake: Omit<FakeGoogle, "url" | "close"> = {
    options,
    sent: [],
    revoked: [],
    refreshTokens: [],
    lastConsent: null,
    revoke: (token) => {
      revoked.add(token);
    },
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && url.pathname === "/o/oauth2/v2/auth") {
      fake.lastConsent = url.searchParams;
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      if (options.consent === "deny") {
        back.searchParams.set("error", "access_denied");
      } else {
        const code = randomUUID();
        codes.set(code, {
          challenge: url.searchParams.get("code_challenge") ?? "",
          email: options.email,
          grantSend: options.grantSend,
        });
        back.searchParams.set("code", code);
      }
      response.writeHead(302, { Location: back.toString() });
      response.end();
      return;
    }
    if (request.method !== "POST") return json(response, 404, {});
    const body = await bodyOf(request);
    if (url.pathname === "/token") {
      const form = new URLSearchParams(body);
      if (
        form.get("client_id") !== FAKE_GOOGLE_CLIENT_ID ||
        form.get("client_secret") !== FAKE_GOOGLE_CLIENT_SECRET
      ) {
        return json(response, 401, { error: "invalid_client" });
      }
      if (form.get("grant_type") === "authorization_code") {
        const pending = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        if (!pending || challenge !== pending.challenge) {
          return json(response, 400, { error: "invalid_grant" });
        }
        const refreshToken = `refresh-${randomUUID()}`;
        const accessToken = `access-${randomUUID()}`;
        grants.set(refreshToken, pending.email);
        accessTokens.set(accessToken, refreshToken);
        fake.refreshTokens.push(refreshToken);
        return json(response, 200, {
          access_token: accessToken,
          expires_in: 3599,
          refresh_token: refreshToken,
          scope: pending.grantSend ? `openid email ${SEND_SCOPE}` : "openid email",
          id_token: idToken(pending.email),
          token_type: "Bearer",
        });
      }
      const refreshToken = form.get("refresh_token") ?? "";
      if (!grants.has(refreshToken) || revoked.has(refreshToken)) {
        return json(response, 400, { error: "invalid_grant" });
      }
      const accessToken = `access-${randomUUID()}`;
      accessTokens.set(accessToken, refreshToken);
      return json(response, 200, { access_token: accessToken, expires_in: 3599 });
    }
    if (url.pathname === "/revoke") {
      if (options.revokeFails) return json(response, 503, {});
      const token = new URLSearchParams(body).get("token") ?? "";
      revoked.add(accessTokens.get(token) ?? token);
      fake.revoked.push(token);
      return json(response, 200, {});
    }
    if (url.pathname === "/gmail/v1/users/me/messages/send") {
      const accessToken = (request.headers.authorization ?? "").replace(/^Bearer /, "");
      const grant = accessTokens.get(accessToken);
      if (grant === undefined || revoked.has(grant)) {
        return json(response, 401, {
          error: { code: 401, message: "Invalid Credentials", errors: [{ reason: "authError" }] },
        });
      }
      const failure = options.sendFailures.shift();
      if (failure) return json(response, failure.status, failure.body);
      const raw = (JSON.parse(body) as { raw: string }).raw;
      fake.sent.push({ raw: Buffer.from(raw, "base64url").toString("utf8"), accessToken });
      return json(response, 200, { id: randomUUID(), threadId: randomUUID(), labelIds: ["SENT"] });
    }
    return json(response, 404, {});
  };

  const server: Server = createServer((request, response) => {
    handle(request, response).catch(() => json(response, 500, {}));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    ...fake,
    get lastConsent() {
      return fake.lastConsent;
    },
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
