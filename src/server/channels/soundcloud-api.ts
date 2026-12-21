import { z } from "zod";

/*
 * SoundCloud's official API, for "Connect SoundCloud" (docs/PROJECT_CONTEXT.md
 * §3.1). LinkTrack only reads. SoundCloud has no scopes, so a connection could
 * do more: this module is where that stops. Never add a call here that posts,
 * likes, follows, comments or uploads.
 */

export interface SoundCloudEndpoints {
  authorize: string;
  token: string;
  /** Every read goes here, and so do the tokens: never follow a link elsewhere. */
  api: string;
}

const SOUNDCLOUD: SoundCloudEndpoints = {
  authorize: "https://secure.soundcloud.com/authorize",
  token: "https://secure.soundcloud.com/oauth/token",
  api: "https://api.soundcloud.com",
};

/** SoundCloud's addresses, or a fake SoundCloud on this machine for tests. */
export function soundCloudEndpoints(fakeBase?: string): SoundCloudEndpoints {
  if (!fakeBase) return SOUNDCLOUD;
  const base = fakeBase.replace(/\/+$/, "");
  return { authorize: `${base}/authorize`, token: `${base}/oauth/token`, api: base };
}

export interface SoundCloudClient {
  clientId: string;
  clientSecret: string;
  endpoints: SoundCloudEndpoints;
  fetch: typeof fetch;
}

/** SoundCloud's own page that asks the artist for permission. */
export function soundCloudAuthorizationUrl(
  client: Pick<SoundCloudClient, "clientId" | "endpoints">,
  request: { redirectUri: string; state: string; codeChallenge: string },
): string {
  const url = new URL(client.endpoints.authorize);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: request.redirectUri,
    response_type: "code",
    code_challenge: request.codeChallenge,
    code_challenge_method: "S256",
    state: request.state,
  }).toString();
  return url.toString();
}

const TIMEOUT_MS = 15_000;

export interface SoundCloudTokens {
  accessToken: string;
  /** Works once: every refresh returns the next one. */
  refreshToken: string;
  accessExpiresAt: Date;
}

/**
 * `revoked`: SoundCloud no longer accepts the grant or the code.
 * `refused`: SoundCloud refused the request itself, such as a wrong client
 * secret. `unavailable`: it could not be reached; try again later.
 */
export type TokenResult =
  | { ok: true; tokens: SoundCloudTokens }
  | { ok: false; error: "revoked" | "refused" | "unavailable" };

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
});
const tokenErrorSchema = z.object({ error: z.string() });

async function jsonOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function requestTokens(
  client: SoundCloudClient,
  grant: Record<string, string>,
  now: Date,
): Promise<TokenResult> {
  let response: Response;
  try {
    response = await client.fetch(client.endpoints.token, {
      method: "POST",
      headers: {
        Accept: "application/json; charset=utf-8",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        ...grant,
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }).toString(),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: "unavailable" };
  }
  if (response.status === 429 || response.status >= 500) {
    return { ok: false, error: "unavailable" };
  }
  const body = await jsonOf(response);
  if (!response.ok) {
    const error = tokenErrorSchema.safeParse(body).data?.error;
    return { ok: false, error: error === "invalid_grant" ? "revoked" : "refused" };
  }
  const parsed = tokenResponseSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: "refused" };
  return {
    ok: true,
    tokens: {
      accessToken: parsed.data.access_token,
      refreshToken: parsed.data.refresh_token,
      accessExpiresAt: new Date(now.getTime() + parsed.data.expires_in * 1000),
    },
  };
}

/** Trades the one-time code from SoundCloud's redirect for tokens. */
export function exchangeSoundCloudCode(
  client: SoundCloudClient,
  request: { code: string; codeVerifier: string; redirectUri: string },
  now: Date = new Date(),
): Promise<TokenResult> {
  return requestTokens(
    client,
    {
      grant_type: "authorization_code",
      code: request.code,
      code_verifier: request.codeVerifier,
      redirect_uri: request.redirectUri,
    },
    now,
  );
}

/**
 * The next pair of tokens. Not tried again on failure: the refresh token works
 * once, and a lost answer may already have used it up.
 */
export function refreshSoundCloudTokens(
  client: SoundCloudClient,
  refreshToken: string,
  now: Date = new Date(),
): Promise<TokenResult> {
  return requestTokens(client, { grant_type: "refresh_token", refresh_token: refreshToken }, now);
}

/**
 * Ends LinkTrack's access at SoundCloud. `unauthorized`: this access token is
 * no longer valid (it may only have run out), so a fresh one must ask again.
 */
export async function disconnectAtSoundCloud(
  client: SoundCloudClient,
  accessToken: string,
): Promise<"ended" | "unauthorized" | "failed"> {
  try {
    const response = await client.fetch(`${client.endpoints.api}/disconnect`, {
      method: "POST",
      headers: { Authorization: `OAuth ${accessToken}` },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return "ended";
    return response.status === 401 ? "unauthorized" : "failed";
  } catch {
    return "failed";
  }
}

export type SoundCloudAnswer =
  | { kind: "ok"; body: unknown }
  /** 404, or 403: not there for this account. */
  | { kind: "missing" }
  | { kind: "unauthorized" }
  | { kind: "rate_limited"; headers: Headers }
  | { kind: "refused" }
  | { kind: "unreachable" };

/**
 * The address of a read, or null when it would leave SoundCloud's API. Pages
 * after the first come from `next_href` in an answer, and the access token
 * goes along with them.
 */
export function soundCloudReadUrl(
  client: Pick<SoundCloudClient, "endpoints">,
  pathOrNextHref: string,
): string | null {
  const url = URL.parse(pathOrNextHref, client.endpoints.api);
  if (url === null || url.origin !== new URL(client.endpoints.api).origin) return null;
  return url.username === "" && url.password === "" ? url.toString() : null;
}

/** One GET with the artist's access token. */
export async function readSoundCloud(
  client: Pick<SoundCloudClient, "endpoints" | "fetch">,
  accessToken: string,
  pathOrNextHref: string,
): Promise<SoundCloudAnswer> {
  const url = soundCloudReadUrl(client, pathOrNextHref);
  if (url === null) return { kind: "refused" };
  let response: Response;
  try {
    response = await client.fetch(url, {
      headers: {
        Accept: "application/json; charset=utf-8",
        Authorization: `OAuth ${accessToken}`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "unreachable" };
  }
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403 || response.status === 404) return { kind: "missing" };
  if (response.status === 429) return { kind: "rate_limited", headers: response.headers };
  if (response.status >= 500) return { kind: "unreachable" };
  if (!response.ok) return { kind: "refused" };
  return { kind: "ok", body: await jsonOf(response) };
}

// Only what LinkTrack uses is read: Zod drops every other field SoundCloud
// sends, such as names, cities and comment texts, before anything sees it.
const personSchema = z.object({ permalink_url: z.string().nullish() });

export const meSchema = z.object({
  urn: z.string(),
  username: z.string().min(1).max(300),
  permalink_url: z.string(),
  followers_count: z.number().int().nonnegative().nullish(),
});

export const trackSchema = z.object({
  urn: z.string(),
  sharing: z.string().nullish(),
  permalink_url: z.string().nullish(),
  favoritings_count: z.number().int().nonnegative().nullish(),
  reposts_count: z.number().int().nonnegative().nullish(),
  comment_count: z.number().int().nonnegative().nullish(),
  user: z.object({ urn: z.string().nullish() }).nullish(),
});
export type SoundCloudTrack = z.infer<typeof trackSchema>;

const page = <T extends z.ZodType>(item: T) =>
  z.object({ collection: z.array(item), next_href: z.string().nullish() });

export const peoplePageSchema = page(personSchema);
export const trackPageSchema = page(trackSchema);
export const commentPageSchema = page(z.object({ user: personSchema.nullish() }));
