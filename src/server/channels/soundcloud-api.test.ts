import { describe, expect, it } from "vitest";
import {
  commentPageSchema,
  disconnectAtSoundCloud,
  exchangeSoundCloudCode,
  readSoundCloud,
  refreshSoundCloudTokens,
  soundCloudAuthorizationUrl,
  soundCloudEndpoints,
  soundCloudReadUrl,
  type SoundCloudClient,
} from "./soundcloud-api";

// No real SoundCloud calls, ever: every request goes to a recording fake.

const now = new Date("2026-12-20T10:00:00Z");

function fakeSoundCloud(answers: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const client: SoundCloudClient = {
    clientId: "client-id",
    clientSecret: "client-secret",
    endpoints: soundCloudEndpoints(),
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      const answer = answers.shift();
      if (!answer) throw new Error("no answer left");
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { client, calls };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe("soundCloudAuthorizationUrl", () => {
  it("asks with PKCE and state, and has no scope to ask for", () => {
    const url = new URL(
      soundCloudAuthorizationUrl(
        { clientId: "client-id", endpoints: soundCloudEndpoints() },
        { redirectUri: "https://app.example.com/cb", state: "s", codeChallenge: "c" },
      ),
    );
    expect(url.origin + url.pathname).toBe("https://secure.soundcloud.com/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-id",
      redirect_uri: "https://app.example.com/cb",
      response_type: "code",
      code_challenge: "c",
      code_challenge_method: "S256",
      state: "s",
    });
  });
});

describe("tokens", () => {
  it("trades the code with the verifier and secret", async () => {
    const { client, calls } = fakeSoundCloud([
      json(200, { access_token: "a", refresh_token: "r", expires_in: 3600, scope: "" }),
    ]);
    expect(
      await exchangeSoundCloudCode(
        client,
        { code: "code", codeVerifier: "verifier", redirectUri: "https://app.example.com/cb" },
        now,
      ),
    ).toEqual({
      ok: true,
      tokens: {
        accessToken: "a",
        refreshToken: "r",
        accessExpiresAt: new Date("2026-12-20T11:00:00Z"),
      },
    });
    expect(calls[0]?.url).toBe("https://secure.soundcloud.com/oauth/token");
    expect(Object.fromEntries(new URLSearchParams(String(calls[0]?.init?.body)))).toEqual({
      grant_type: "authorization_code",
      code: "code",
      code_verifier: "verifier",
      redirect_uri: "https://app.example.com/cb",
      client_id: "client-id",
      client_secret: "client-secret",
    });
  });

  it("tells a withdrawn grant from a wrong key and from an outage", async () => {
    const refresh = async (answer: Response | Error) => {
      const { client, calls } = fakeSoundCloud([answer]);
      const result = await refreshSoundCloudTokens(client, "r", now);
      expect(calls).toHaveLength(1);
      return result;
    };
    expect(await refresh(json(400, { error: "invalid_grant" }))).toEqual({
      ok: false,
      error: "revoked",
    });
    expect(await refresh(json(401, { error: "invalid_client" }))).toEqual({
      ok: false,
      error: "refused",
    });
    for (const answer of [json(503, {}), json(429, {}), new TypeError("fetch failed")]) {
      expect(await refresh(answer)).toEqual({ ok: false, error: "unavailable" });
    }
  });

  it("tells an ended access from a token that no longer works", async () => {
    const { client, calls } = fakeSoundCloud([
      new Response(null, { status: 204 }),
      json(401, {}),
      json(500, {}),
      new TypeError("fetch failed"),
    ]);
    expect(await disconnectAtSoundCloud(client, "a")).toBe("ended");
    expect(calls[0]).toMatchObject({
      url: "https://api.soundcloud.com/disconnect",
      init: { method: "POST", headers: { Authorization: "OAuth a" } },
    });
    expect(await disconnectAtSoundCloud(client, "a")).toBe("unauthorized");
    expect(await disconnectAtSoundCloud(client, "a")).toBe("failed");
    expect(await disconnectAtSoundCloud(client, "a")).toBe("failed");
  });
});

describe("readSoundCloud", () => {
  it("never takes the access token to another host", async () => {
    const { client, calls } = fakeSoundCloud([]);
    for (const href of [
      "https://example.com/me/followers?cursor=2",
      "http://api.soundcloud.com/me/followers",
      "//example.com/x",
      "https://user:pass@api.soundcloud.com/me",
    ]) {
      expect(soundCloudReadUrl(client, href)).toBeNull();
      expect(await readSoundCloud(client, "a", href)).toEqual({ kind: "refused" });
    }
    expect(calls).toHaveLength(0);
  });

  it("only ever sends GET requests", async () => {
    const { client, calls } = fakeSoundCloud([json(200, { urn: "soundcloud:users:1" })]);
    expect(await readSoundCloud(client, "a", "/me")).toEqual({
      kind: "ok",
      body: { urn: "soundcloud:users:1" },
    });
    expect(calls[0]?.url).toBe("https://api.soundcloud.com/me");
    expect(calls[0]?.init?.method).toBeUndefined();
  });

  it("sorts the refusals", async () => {
    const { client } = fakeSoundCloud([
      json(401, {}),
      json(403, {}),
      json(404, {}),
      json(429, {}, { "Retry-After": "5" }),
      json(502, {}),
      json(400, {}),
      new TypeError("fetch failed"),
    ]);
    const kinds = [];
    for (let i = 0; i < 7; i += 1) kinds.push((await readSoundCloud(client, "a", "/me")).kind);
    expect(kinds).toEqual([
      "unauthorized",
      "missing",
      "missing",
      "rate_limited",
      "unreachable",
      "refused",
      "unreachable",
    ]);
  });
});

describe("what is read from an answer", () => {
  it("drops comment texts and names before anything sees them", () => {
    expect(
      commentPageSchema.parse({
        collection: [
          {
            body: "Huge track",
            user: { username: "Theo", permalink_url: "https://soundcloud.com/dj_theo" },
          },
        ],
        next_href: null,
      }),
    ).toEqual({
      collection: [{ user: { permalink_url: "https://soundcloud.com/dj_theo" } }],
      next_href: null,
    });
  });
});
