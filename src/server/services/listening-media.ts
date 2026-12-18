import "server-only";
import { logger } from "@/lib/logger";
import { isPublicHostname } from "@/lib/public-host";
import { decrypt } from "@/server/crypto/encryption";
import { verifyDownload, verifyListenSession } from "@/server/crypto/listening";
import {
  attachmentDisposition,
  fileNameFromUrl,
  singleByteRange,
} from "@/server/domain/listening/http";
import { mayStream } from "@/server/domain/listening/access";
import { sessionHasPlayed } from "@/server/repositories/listen-activity";
import {
  getDownloadAsset,
  getDownloadTrackDetails,
  getLinkTrack,
  getStreamAsset,
  type StoredAsset,
} from "@/server/repositories/listen-links";
import { getTrackAudio } from "@/server/repositories/track-audio";
import { addServedBytes } from "@/server/repositories/traffic";
import { isArtistVisitor, openListenLink, type OpenListenLink } from "./listening";
import { audioResponse, taggedDownloadResponse } from "./track-audio";

const log = logger.child({ component: "listening-media" });

export type Fetch = typeof fetch;

/** Waiting longer for the first byte than this means the host is not answering. */
const UPSTREAM_HEADERS_TIMEOUT_MS = 15_000;
const ARTWORK_TIMEOUT_MS = 8000;
const ARTWORK_MAX_BYTES = 5 * 1024 * 1024;
const ARTWORK_MAX_REDIRECTS = 3;
// SVG can carry scripts, so it is not served from this origin.
const ARTWORK_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
// Dropbox answers raw=1 with a redirect to its content host (PROJECT_CONTEXT §3.4).
const DROPBOX_HOST = /(?:^|\.)(?:dropbox\.com|dropboxusercontent\.com)$/i;
const PASSED_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
];

/**
 * The answer for every closed link, missing file and refused request. It says
 * nothing about why, so tokens cannot be probed (CLAUDE.md §10).
 */
export function unavailableResponse(): Response {
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

function upstreamFailed(): Response {
  return new Response(null, { status: 502, headers: { "Cache-Control": "no-store" } });
}

type UpstreamFailure = "unreachable" | "status" | "not_audio" | "foreign_host";

/**
 * Fetches a Dropbox file with the browser's Range, following Dropbox's
 * redirects. A dead or wrong link answers `200 text/html` (spike 2026-12-15),
 * so the content type decides, not the status. The timeout covers the headers
 * only; the body may take as long as the listener's connection needs.
 */
async function fetchDropbox(
  url: string,
  range: string | null,
  signal: AbortSignal | undefined,
  fetchImpl: Fetch,
): Promise<{ ok: true; response: Response } | { ok: false; failure: UpstreamFailure }> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, UPSTREAM_HEADERS_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: range ? { range } : {},
      redirect: "follow",
      signal: controller.signal,
    });
  } catch {
    return { ok: false, failure: "unreachable" };
  } finally {
    clearTimeout(timer);
  }

  const failure = ((): UpstreamFailure | null => {
    if (!DROPBOX_HOST.test(new URL(response.url || url).hostname)) return "foreign_host";
    if (response.status !== 200 && response.status !== 206 && response.status !== 416) {
      return "status";
    }
    const type = response.headers.get("content-type")?.toLowerCase() ?? "";
    return type.startsWith("text/html") ? "not_audio" : null;
  })();
  if (failure) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, failure };
  }
  return { ok: true, response };
}

async function relayAsset(
  asset: StoredAsset | null,
  request: { range: string | null; signal?: AbortSignal },
  disposition: (url: string) => string,
  fetchImpl: Fetch,
): Promise<Response> {
  if (asset?.kind !== "dropbox") return unavailableResponse();
  let url: string;
  try {
    url = decrypt("asset-url", asset.urlEncrypted);
  } catch (error) {
    log.warn("could not decrypt an audio link", { error });
    return upstreamFailed();
  }
  const upstream = await fetchDropbox(
    url,
    singleByteRange(request.range),
    request.signal,
    fetchImpl,
  );
  if (!upstream.ok) {
    // The reason only: the link itself carries the Dropbox key.
    log.warn("audio host did not serve the file", { reason: upstream.failure });
    return upstreamFailed();
  }

  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Disposition": disposition(url),
    "X-Content-Type-Options": "nosniff",
  });
  for (const name of PASSED_HEADERS) {
    const value = upstream.response.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (!headers.has("accept-ranges")) headers.set("Accept-Ranges", "bytes");
  return new Response(upstream.response.body, { status: upstream.response.status, headers });
}

/**
 * Counts what an answer really sends, for the admin's traffic figure (the
 * biggest running cost). The declared length would over-count: a seek asks
 * for the rest of the file and drops it after a few pieces, and a HEAD
 * request sends no body. So the bytes are counted as the listener reads
 * them, and recorded once when the answer ends or is dropped. Never breaks
 * playback: a failed count is logged.
 */
function counted(workspaceId: string, response: Response): Response {
  if (!response.body || (response.status !== 200 && response.status !== 206)) return response;
  const source = response.body.getReader();
  let bytes = 0;
  let recorded = false;
  const record = async () => {
    if (recorded || bytes === 0) return;
    recorded = true;
    await addServedBytes(workspaceId, bytes, new Date()).catch((error: unknown) => {
      log.warn("could not count served audio", { error });
    });
  };
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const chunk = await source.read();
          if (chunk.done) {
            await record();
            controller.close();
            return;
          }
          bytes += chunk.value.byteLength;
          controller.enqueue(chunk.value);
        } catch (error) {
          await record();
          controller.error(error);
        }
      },
      async cancel(reason) {
        await record();
        await source.cancel(reason);
      },
      // No read-ahead: a piece is fetched only when the listener asks for it.
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: response.status, headers: response.headers });
}

/**
 * Streams a Dropbox-hosted track through this instance (ADR-0003, decision 1):
 * the Dropbox link never reaches the browser, and revoking the listening link
 * really stops playback. SoundCloud tracks play in the widget instead.
 */
export async function streamAudio(
  input: {
    token: string;
    range: string | null;
    /** The page's signed session (`s`), sent when the link has a play limit. */
    signedSessionId?: string | null;
    headers?: Headers;
    signal?: AbortSignal;
    now?: Date;
  },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  const now = input.now ?? new Date();
  const link = await openListenLink(input.token, now);
  if (!link) return unavailableResponse();
  if (!(await mayStreamNow(link, input, now))) return unavailableResponse();
  const linkTrack = await getLinkTrack(link.workspaceId, link.id);
  if (!linkTrack) return unavailableResponse();
  const upload = await getTrackAudio(link.workspaceId, linkTrack.trackId);
  if (upload) return counted(link.workspaceId, await audioResponse(upload, input.range));
  return counted(
    link.workspaceId,
    await relayAsset(
      await getStreamAsset(link.workspaceId, linkTrack.trackId),
      input,
      () => "inline",
      fetchImpl,
    ),
  );
}

/**
 * A link whose plays are used up serves no new play. The visit that used the
 * last one may finish it (its session already recorded a play), and the
 * artist may always listen.
 */
async function mayStreamNow(
  link: OpenListenLink,
  input: { signedSessionId?: string | null; headers?: Headers },
  now: Date,
): Promise<boolean> {
  if (mayStream({ ...link, visitAlreadyPlaying: false })) return true;
  const claim = input.signedSessionId
    ? verifyListenSession(input.signedSessionId, link.id, now)
    : null;
  if (claim && (await sessionHasPlayed(link.workspaceId, link.id, claim.sessionId))) return true;
  return input.headers ? isArtistVisitor(input.headers, link.workspaceId) : false;
}

/** The file behind a download grant that /download handed out. */
export async function streamDownloadFile(
  input: {
    token: string;
    expires: string | null;
    signature: string | null;
    range: string | null;
    /** Written into the file's comment tag, in the recipient's language. */
    tagComment?: string;
    signal?: AbortSignal;
    now?: Date;
  },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  const link = await openListenLink(input.token, input.now);
  if (!link?.allowDownload) return unavailableResponse();
  if (!verifyDownload(link.id, input, input.now)) return unavailableResponse();
  const details = await getDownloadTrackDetails(link.workspaceId, link.id);
  if (!details) return unavailableResponse();
  // A download link the artist added on purpose wins over the uploaded file.
  const asset = await getDownloadAsset(link.workspaceId, details.trackId);
  if (asset) {
    return counted(
      link.workspaceId,
      await relayAsset(
        asset,
        input,
        (url) => attachmentDisposition(fileNameFromUrl(url) ?? "download"),
        fetchImpl,
      ),
    );
  }
  const upload = await getTrackAudio(link.workspaceId, details.trackId);
  if (!upload) return unavailableResponse();
  return counted(
    link.workspaceId,
    await taggedDownloadResponse(
      upload,
      { ...details, label: null, comment: input.tagComment ?? null },
      input.range,
    ),
  );
}

async function readLimited(body: ReadableStream<Uint8Array>, max: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function fetchArtwork(
  url: string,
  fetchImpl: Fetch,
): Promise<{ body: Buffer; type: string } | null> {
  const signal = AbortSignal.timeout(ARTWORK_TIMEOUT_MS);
  let current = new URL(url);
  for (let hop = 0; hop <= ARTWORK_MAX_REDIRECTS; hop++) {
    if (current.protocol !== "https:" || !isPublicHostname(current.hostname)) return null;
    const response = await fetchImpl(current, {
      redirect: "manual",
      signal,
      headers: { accept: [...ARTWORK_TYPES].join(", ") },
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => undefined);
      current = new URL(location, current);
      continue;
    }
    const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    const length = Number(response.headers.get("content-length") ?? 0);
    if (!response.ok || !ARTWORK_TYPES.has(type) || length > ARTWORK_MAX_BYTES || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const body = await readLimited(response.body, ARTWORK_MAX_BYTES);
    return body ? { body, type } : null;
  }
  return null;
}

/**
 * Serves the track's artwork from this origin, so the recipient's browser
 * never contacts the image host (ADR-0002 §3: no third parties on the page).
 * The artist typed the link, so it is fetched only over https from a public
 * host, as a known image type and size, with few redirects.
 */
export async function streamArtwork(
  input: { token: string; now?: Date },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  const link = await openListenLink(input.token, input.now);
  if (!link) return unavailableResponse();
  const linkTrack = await getLinkTrack(link.workspaceId, link.id);
  if (!linkTrack?.artworkUrl) return unavailableResponse();
  let artwork: Awaited<ReturnType<typeof fetchArtwork>>;
  try {
    artwork = await fetchArtwork(linkTrack.artworkUrl, fetchImpl);
  } catch (error) {
    log.warn("artwork could not be fetched", { error });
    artwork = null;
  }
  if (!artwork) return unavailableResponse();
  return new Response(new Uint8Array(artwork.body), {
    headers: {
      "Content-Type": artwork.type,
      "Content-Length": String(artwork.body.byteLength),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
