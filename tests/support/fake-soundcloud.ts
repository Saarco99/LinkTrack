// A stand-in for SoundCloud's OAuth and API, so no test ever talks to
// SoundCloud. It checks what the real one checks that matters here: client ID
// and secret, the PKCE verifier, single-use refresh tokens, an access token
// on every read, and access that ends on /disconnect. Fictional people only.
import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export const FAKE_SOUNDCLOUD_CLIENT_ID = "fake-soundcloud-client";
export const FAKE_SOUNDCLOUD_CLIENT_SECRET = "fake-soundcloud-secret";

export interface FakeSoundCloudTrack {
  sharing: "public" | "private";
  /** The track's path on soundcloud.com, such as `nova-lights/night-drive`. */
  path: string;
  secretToken?: string;
  uploaderUrn?: string;
  /** Profile permalinks (`dj_theo`) of the people on each list. */
  likes: string[];
  reposts: string[];
  comments: string[];
}

export interface FakeSoundCloudOptions {
  account: { urn: string; username: string; permalink: string };
  consent: "allow" | "deny";
  /** Profile permalinks of the account's followers. */
  followers: string[];
  /** By numeric track id. */
  tracks: Record<string, FakeSoundCloudTrack>;
  /** Answer this many API reads with a 429 first. */
  rateLimits: number;
  retryAfterSeconds: number;
  /** Seconds an access token lasts. */
  accessLifetime: number;
}

export interface FakeSoundCloud {
  url: string;
  options: FakeSoundCloudOptions;
  /** Every request, as `METHOD /path`. */
  requests: string[];
  refreshTokens: string[];
  disconnected: number;
  lastAuthorize: URLSearchParams | null;
  /** Ends every grant, as when the artist removes LinkTrack on SoundCloud. */
  revokeAll(): void;
  close(): Promise<void>;
}

function person(permalink: string) {
  return {
    urn: `soundcloud:users:${createHash("sha256").update(permalink).digest().readUInt32BE(0)}`,
    username: permalink.replace(/[_-]/g, " "),
    city: "Example City",
    permalink_url: `https://soundcloud.com/${permalink}`,
  };
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function json(response: ServerResponse, status: number, body: unknown, headers = {}) {
  response.writeHead(status, { "Content-Type": "application/json", ...headers });
  response.end(JSON.stringify(body));
}

export async function startFakeSoundCloud(
  port = 0,
  initial: Partial<FakeSoundCloudOptions> = {},
): Promise<FakeSoundCloud> {
  const options: FakeSoundCloudOptions = {
    account: { urn: "soundcloud:users:1001", username: "Nova Lights", permalink: "nova-lights" },
    consent: "allow",
    followers: [],
    tracks: {},
    rateLimits: 0,
    retryAfterSeconds: 1,
    accessLifetime: 3600,
    ...initial,
  };
  const codes = new Map<string, string>();
  /** Live refresh tokens, and the grant each belongs to. */
  const refresh = new Map<string, string>();
  const access = new Map<string, string>();
  const endedGrants = new Set<string>();
  let baseUrl = "";
  const fake: Omit<FakeSoundCloud, "url" | "close"> = {
    options,
    requests: [],
    refreshTokens: [],
    disconnected: 0,
    lastAuthorize: null,
    revokeAll: () => {
      for (const grant of [...refresh.values(), ...access.values()]) endedGrants.add(grant);
    },
  };

  const issue = (grant: string) => {
    const refreshToken = `refresh-${randomUUID()}`;
    const accessToken = `access-${randomUUID()}`;
    refresh.set(refreshToken, grant);
    access.set(accessToken, grant);
    fake.refreshTokens.push(refreshToken);
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: options.accessLifetime,
      scope: "",
      token_type: "bearer",
    };
  };

  const pageOf = (url: URL, items: unknown[]) => {
    const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 50));
    const offset = Number(url.searchParams.get("cursor") ?? 0);
    const next = new URL(url.pathname, baseUrl);
    next.searchParams.set("limit", String(limit));
    next.searchParams.set("linked_partitioning", "true");
    next.searchParams.set("cursor", String(offset + limit));
    return {
      collection: items.slice(offset, offset + limit),
      next_href: offset + limit < items.length ? next.toString() : null,
    };
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    fake.requests.push(`${request.method} ${url.pathname}`);
    if (request.method === "GET" && url.pathname === "/authorize") {
      fake.lastAuthorize = url.searchParams;
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      if (options.consent === "deny") {
        back.searchParams.set("error", "access_denied");
      } else {
        const code = randomUUID();
        codes.set(code, url.searchParams.get("code_challenge") ?? "");
        back.searchParams.set("code", code);
      }
      response.writeHead(302, { Location: back.toString() });
      response.end();
      return;
    }
    if (request.method === "POST" && url.pathname === "/oauth/token") {
      const form = new URLSearchParams(await bodyOf(request));
      if (
        form.get("client_id") !== FAKE_SOUNDCLOUD_CLIENT_ID ||
        form.get("client_secret") !== FAKE_SOUNDCLOUD_CLIENT_SECRET
      ) {
        return json(response, 401, { error: "invalid_client" });
      }
      if (form.get("grant_type") === "authorization_code") {
        const challenge = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const verifier = createHash("sha256")
          .update(form.get("code_verifier") ?? "")
          .digest("base64url");
        if (challenge === undefined || challenge !== verifier) {
          return json(response, 400, { error: "invalid_grant" });
        }
        return json(response, 200, issue(randomUUID()));
      }
      const token = form.get("refresh_token") ?? "";
      const grant = refresh.get(token);
      // Single use: a refresh token is gone once it was traded.
      refresh.delete(token);
      if (grant === undefined || endedGrants.has(grant)) {
        return json(response, 400, { error: "invalid_grant" });
      }
      return json(response, 200, issue(grant));
    }

    const token = (request.headers.authorization ?? "").replace(/^OAuth /, "");
    const grant = access.get(token);
    if (grant === undefined || endedGrants.has(grant)) {
      return json(response, 401, { code: 401, message: "401 - Unauthorized" });
    }
    if (request.method === "POST" && url.pathname === "/disconnect") {
      endedGrants.add(grant);
      fake.disconnected += 1;
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.method !== "GET") return json(response, 405, {});
    if (options.rateLimits > 0) {
      options.rateLimits -= 1;
      return json(
        response,
        429,
        { code: 429 },
        { "Retry-After": String(options.retryAfterSeconds) },
      );
    }
    const { account } = options;
    if (url.pathname === "/me") {
      return json(response, 200, {
        urn: account.urn,
        username: account.username,
        permalink_url: `https://soundcloud.com/${account.permalink}`,
        followers_count: options.followers.length + 40,
        city: "Example City",
      });
    }
    if (url.pathname === "/me/followers") {
      return json(response, 200, pageOf(url, options.followers.map(person)));
    }
    const match = /^\/tracks\/soundcloud:tracks:(\d+)(?:\/(favoriters|reposters|comments))?$/.exec(
      url.pathname,
    );
    const track = match?.[1] ? options.tracks[match[1]] : undefined;
    if (!match || !track) return json(response, 404, { code: 404 });
    if (match[2] === undefined) {
      if (
        track.sharing === "private" &&
        url.searchParams.get("secret_token") !== track.secretToken
      ) {
        return json(response, 404, { code: 404 });
      }
      return json(response, 200, {
        urn: `soundcloud:tracks:${match[1]}`,
        title: "A track",
        sharing: track.sharing,
        permalink_url: `https://soundcloud.com/${track.path}${
          track.sharing === "private" ? `/${track.secretToken}` : ""
        }`,
        favoritings_count: track.likes.length + 3,
        reposts_count: track.reposts.length,
        comment_count: track.comments.length,
        user: { urn: track.uploaderUrn ?? account.urn },
      });
    }
    if (match[2] === "comments") {
      return json(
        response,
        200,
        pageOf(
          url,
          track.comments.map((permalink) => ({ body: "Big tune", user: person(permalink) })),
        ),
      );
    }
    const list = match[2] === "favoriters" ? track.likes : track.reposts;
    return json(response, 200, pageOf(url, list.map(person)));
  };

  const server: Server = createServer((request, response) => {
    handle(request, response).catch(() => json(response, 500, {}));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    ...fake,
    get disconnected() {
      return fake.disconnected;
    },
    get lastAuthorize() {
      return fake.lastAuthorize;
    },
    url: baseUrl,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
