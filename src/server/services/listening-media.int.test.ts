import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  createListenFixture,
  DROPBOX_DOWNLOAD_URL,
  DROPBOX_STREAM_URL,
  SOUNDCLOUD_SECRET_URL,
} from "@tests/integration/listening-fixtures";
import { signDownload } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { listenLink } from "@/server/db/schema";
import { addServedBytes, servedBytesFor, servedBytesSince } from "@/server/repositories/traffic";
import { streamArtwork, streamAudio, streamDownloadFile, type Fetch } from "./listening-media";

const AUDIO = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00]);

/** A fake upstream that answers like Dropbox after its redirect, and records what it was asked. */
function upstream(
  answer: {
    status?: number;
    headers?: Record<string, string>;
    body?: BodyInit | null;
    url?: string;
  } = {},
) {
  return vi.fn<Fetch>(async () => {
    const response = new Response(answer.body === undefined ? AUDIO : answer.body, {
      status: answer.status ?? 206,
      headers: answer.headers ?? {
        "content-type": "audio/mpeg",
        "content-length": "5",
        "content-range": "bytes 0-4/5000",
        "accept-ranges": "bytes",
      },
    });
    Object.defineProperty(response, "url", {
      value: answer.url ?? "https://uc1234.dl.dropboxusercontent.com/cd/0/inline/abc",
    });
    return response;
  });
}

function requestedUrl(fetchMock: ReturnType<typeof upstream>, call = 0): string {
  const [input] = fetchMock.mock.calls[call] ?? [];
  return input instanceof URL ? input.toString() : String(input);
}

function requestedHeaders(fetchMock: ReturnType<typeof upstream>): Headers {
  return new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
}

function exposesSecrets(response: Response): boolean {
  return [...response.headers.values()].some((value) => /dropbox|rlkey/i.test(value));
}

describe("streamAudio", () => {
  it("relays a Range request to Dropbox and the partial answer back", async () => {
    const fixture = await createListenFixture();
    const fetchMock = upstream();
    const response = await streamAudio({ token: fixture.token, range: "bytes=0-4" }, fetchMock);

    expect(requestedUrl(fetchMock)).toBe(DROPBOX_STREAM_URL);
    expect(requestedHeaders(fetchMock).get("range")).toBe("bytes=0-4");
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 0-4/5000");
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(AUDIO);
    expect(exposesSecrets(response)).toBe(false);
  });

  it("streams the whole file without a Range, and drops ranges it does not understand", async () => {
    const fixture = await createListenFixture();
    const fetchMock = upstream({ status: 200, headers: { "content-type": "audio/mpeg" } });
    const response = await streamAudio({ token: fixture.token, range: "bytes=0-1,5-9" }, fetchMock);
    expect(requestedHeaders(fetchMock).has("range")).toBe(false);
    expect(response.status).toBe(200);
    expect(response.headers.get("accept-ranges")).toBe("bytes");
  });

  it("answers closed links without contacting Dropbox", async () => {
    const fixture = await createListenFixture({ state: "revoked" });
    const fetchMock = upstream();
    const response = await streamAudio({ token: fixture.token, range: null }, fetchMock);
    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not proxy SoundCloud tracks, which play in the widget", async () => {
    const fixture = await createListenFixture({
      stream: { kind: "soundcloud_secret", url: SOUNDCLOUD_SECRET_URL, soundcloudTrackId: "42" },
    });
    const fetchMock = upstream();
    expect((await streamAudio({ token: fixture.token, range: null }, fetchMock)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a dead Dropbox link, which answers 200 text/html", async () => {
    const fixture = await createListenFixture();
    const fetchMock = upstream({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: "<html>Dropbox</html>",
      url: "https://www.dropbox.com/scl/fi/abc123/night-drive.mp3",
    });
    const response = await streamAudio({ token: fixture.token, range: null }, fetchMock);
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("");
  });

  it("refuses redirects away from Dropbox and unreachable hosts", async () => {
    const fixture = await createListenFixture();
    const foreign = upstream({ url: "https://evil.example.com/audio.mp3" });
    expect((await streamAudio({ token: fixture.token, range: null }, foreign)).status).toBe(502);
    const unreachable = vi.fn<Fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect((await streamAudio({ token: fixture.token, range: null }, unreachable)).status).toBe(
      502,
    );
  });
});

describe("Dropbox's content address", () => {
  const CONTENT_URL = "https://uc1234.dl.dropboxusercontent.com/cd/0/inline/abc";

  it("is asked directly after the first redirect, so a seek costs one trip", async () => {
    const fixture = await createListenFixture();
    const fetchMock = upstream({ url: CONTENT_URL });
    await (await streamAudio({ token: fixture.token, range: "bytes=0-" }, fetchMock)).arrayBuffer();
    const seek = await streamAudio({ token: fixture.token, range: "bytes=4000-" }, fetchMock);

    expect(seek.status).toBe(206);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestedUrl(fetchMock, 0)).toBe(DROPBOX_STREAM_URL);
    expect(requestedUrl(fetchMock, 1)).toBe(CONTENT_URL);
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("range")).toBe("bytes=4000-");
    expect(exposesSecrets(seek)).toBe(false);
  });

  it("is dropped when it stops working, and the shared link is asked again", async () => {
    const fixture = await createListenFixture();
    const fetchMock = upstream({ url: CONTENT_URL });
    await (await streamAudio({ token: fixture.token, range: null }, fetchMock)).arrayBuffer();
    fetchMock.mockImplementationOnce(async () => {
      const expired = new Response("<html>gone</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
      Object.defineProperty(expired, "url", { value: CONTENT_URL });
      return expired;
    });

    const response = await streamAudio({ token: fixture.token, range: "bytes=0-4" }, fetchMock);
    expect(response.status).toBe(206);
    expect(requestedUrl(fetchMock, 1)).toBe(CONTENT_URL);
    expect(requestedUrl(fetchMock, 2)).toBe(DROPBOX_STREAM_URL);
  });

  it("never outlives the listening link: a revoked link is refused at once", async () => {
    const fixture = await createListenFixture();
    const fetchMock = upstream({ url: CONTENT_URL });
    await (await streamAudio({ token: fixture.token, range: null }, fetchMock)).arrayBuffer();
    await db()
      .update(listenLink)
      .set({ revokedAt: new Date() })
      .where(eq(listenLink.id, fixture.linkId));

    const response = await streamAudio({ token: fixture.token, range: "bytes=10-" }, fetchMock);
    expect(response.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("streamDownloadFile", () => {
  it("serves the file as an attachment for a valid grant", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const grant = signDownload({ linkId: fixture.linkId });
    const fetchMock = upstream({ status: 200, headers: { "content-type": "audio/wav" } });
    const response = await streamDownloadFile(
      {
        token: fixture.token,
        expires: String(grant.expires),
        signature: grant.signature,
        range: null,
      },
      { fetchImpl: fetchMock, tool: null },
    );
    expect(requestedUrl(fetchMock)).toBe(DROPBOX_DOWNLOAD_URL);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="Night Drive (Extended).wav"; filename*=UTF-8''Night%20Drive%20%28Extended%29.wav`,
    );
    expect(exposesSecrets(response)).toBe(false);
  });

  it("refuses missing, forged and foreign grants, and links without downloads", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const other = await createListenFixture({ allowDownload: true });
    const disabled = await createListenFixture();
    const fetchMock = upstream();
    const otherGrant = signDownload({ linkId: other.linkId });
    const cases = [
      { token: fixture.token, expires: null, signature: null },
      { token: fixture.token, expires: String(Date.now() + 60_000), signature: "x".repeat(43) },
      {
        token: fixture.token,
        expires: String(otherGrant.expires),
        signature: otherGrant.signature,
      },
      (() => {
        const grant = signDownload({ linkId: disabled.linkId });
        return {
          token: disabled.token,
          expires: String(grant.expires),
          signature: grant.signature,
        };
      })(),
    ];
    for (const input of cases) {
      expect(
        (await streamDownloadFile({ ...input, range: null }, { fetchImpl: fetchMock, tool: null }))
          .status,
      ).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("streamArtwork", () => {
  it("serves the artwork from this origin", async () => {
    const fixture = await createListenFixture({ artworkUrl: "https://img.example.com/cover.jpg" });
    const fetchMock = upstream({
      status: 200,
      headers: { "content-type": "image/jpeg" },
      body: new Uint8Array([0xff, 0xd8, 0xff]),
    });
    const response = await streamArtwork({ token: fixture.token }, fetchMock);
    expect(requestedUrl(fetchMock)).toBe("https://img.example.com/cover.jpg");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([0xff, 0xd8, 0xff]),
    );
  });

  it("refuses internal hosts, insecure redirects and non-image answers", async () => {
    const internal = await createListenFixture({ artworkUrl: "https://10.0.0.5/cover.jpg" });
    const fetchMock = upstream();
    expect((await streamArtwork({ token: internal.token }, fetchMock)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();

    const redirected = await createListenFixture({ artworkUrl: "https://img.example.com/a.jpg" });
    const toHttp = upstream({
      status: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data" },
      body: null,
    });
    expect((await streamArtwork({ token: redirected.token }, toHttp)).status).toBe(404);
    expect(toHttp).toHaveBeenCalledTimes(1);

    const svg = upstream({ status: 200, headers: { "content-type": "image/svg+xml" } });
    expect((await streamArtwork({ token: redirected.token }, svg)).status).toBe(404);
  });

  it("answers 404 when the track has no artwork", async () => {
    const fixture = await createListenFixture();
    const fetchMock = upstream();
    expect((await streamArtwork({ token: fixture.token }, fetchMock)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("audio served per workspace", () => {
  const today = () => new Date();

  const servedFor = (workspaceId: string) =>
    servedBytesFor(workspaceId, new Date(Date.now() - 86_400_000));

  /** Reads the whole answer, as a browser that plays to the end does. */
  const sent = async (answer: Promise<Response>) => (await answer).arrayBuffer();

  /** A 1,000-byte file that arrives in two pieces of 400 and 600 bytes. */
  const inTwoPieces = () =>
    upstream({
      status: 200,
      headers: { "content-type": "audio/mpeg", "content-length": "1000" },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(400));
          controller.enqueue(new Uint8Array(600));
          controller.close();
        },
      }),
    });

  // A seek asks for "bytes=N-", the rest of the file, then drops the answer
  // after a few pieces; a HEAD request sends no body at all. Counting the
  // declared length would count the rest of the file for each.
  it("counts only what reached the listener when they stop early", async () => {
    const fixture = await createListenFixture();
    const answer = await streamAudio({ token: fixture.token, range: null }, inTwoPieces());
    const reader = answer.body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(await servedFor(fixture.workspaceId)).toBe(400);
  });

  it("counts nothing for an answer whose body is never read", async () => {
    const fixture = await createListenFixture();
    const answer = await streamAudio({ token: fixture.token, range: null }, inTwoPieces());
    await answer.body!.cancel();
    expect(await servedFor(fixture.workspaceId)).toBe(0);
  });

  it("counts the bytes of each answer, ranges included, per workspace", async () => {
    const first = await createListenFixture();
    const second = await createListenFixture();

    // A 206 for bytes 0-4: five bytes.
    await sent(streamAudio({ token: first.token, range: "bytes=0-4" }, upstream()));
    // A whole 1,000-byte answer.
    await sent(
      streamAudio(
        { token: first.token, range: null },
        upstream({
          status: 200,
          headers: { "content-type": "audio/mpeg", "content-length": "1000" },
          body: new Uint8Array(1000),
        }),
      ),
    );
    await sent(streamAudio({ token: second.token, range: "bytes=0-4" }, upstream()));

    expect(await servedFor(first.workspaceId)).toBe(1005);
    expect(await servedFor(second.workspaceId)).toBe(5);
  });

  it("counts downloads and nothing for refused requests", async () => {
    const fixture = await createListenFixture({ allowDownload: true });
    const grant = signDownload({ linkId: fixture.linkId });
    await sent(
      streamDownloadFile(
        {
          token: fixture.token,
          expires: String(grant.expires),
          signature: grant.signature,
          range: null,
        },
        {
          fetchImpl: upstream({
            status: 200,
            headers: { "content-type": "audio/wav", "content-length": "300" },
            body: new Uint8Array(300),
          }),
          tool: null,
        },
      ),
    );
    await streamDownloadFile(
      { token: fixture.token, expires: String(grant.expires), signature: "forged", range: null },
      { fetchImpl: upstream(), tool: null },
    );
    expect(await servedFor(fixture.workspaceId)).toBe(300);
  });

  it("adds into one row per workspace and day", async () => {
    const fixture = await createListenFixture();
    await addServedBytes(fixture.workspaceId, 10, today());
    await addServedBytes(fixture.workspaceId, 15, today());
    expect(await servedFor(fixture.workspaceId)).toBe(25);
  });
});

describe("servedBytesSince", () => {
  it("sums every workspace and lists the five biggest, biggest first", async () => {
    const since = new Date(Date.now() - 86_400_000);
    const before = await servedBytesSince(since);
    const fixture = await createListenFixture();
    await addServedBytes(fixture.workspaceId, 10 ** 12, new Date());

    const after = await servedBytesSince(since);
    expect(after.total).toBe(before.total + 10 ** 12);
    expect(after.top[0]).toEqual({
      workspaceId: fixture.workspaceId,
      workspaceName: "Listening fixture",
      bytes: 10 ** 12,
    });
    expect(after.top.length).toBeLessThanOrEqual(5);
  });
});
