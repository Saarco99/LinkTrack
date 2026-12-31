import "server-only";
import { logger } from "@/lib/logger";
import { isPublicHostname } from "@/lib/public-host";
import { decrypt } from "@/server/crypto/encryption";
import { verifyDownload, verifyListenSession } from "@/server/crypto/listening";
import { markedFileName } from "@/server/domain/leaks/marking";
import { attachmentDisposition, singleByteRange } from "@/server/domain/listening/http";
import { mayStream } from "@/server/domain/listening/access";
import { listenerFile, mayKeepStreamLink } from "@/server/domain/stream-copy";
import { sessionHasPlayed } from "@/server/repositories/listen-activity";
import {
  getDownloadTrackDetails,
  getLinkTrack,
  type DownloadTrackDetails,
  getStreamAsset,
  type StoredAsset,
} from "@/server/repositories/listen-links";
import { getTrackStreamFile } from "@/server/repositories/track-audio";
import { addServedBytes } from "@/server/repositories/traffic";
import { uploadStoredAt } from "@/server/storage/uploads";
import { fetchDropbox, type Fetch } from "./dropbox";
import { isArtistVisitor, openListenLink, trackParam, type OpenListenLink } from "./listening";
import type { MarkOwner } from "@/server/repositories/download-marks";
import { loadDownloadSource, prepareDownload, type MarkingDeps } from "./marked-downloads";
import { audioResponse, taggedDownloadResponse, type DownloadFile } from "./track-audio";

const log = logger.child({ component: "listening-media" });

export type { Fetch } from "./dropbox";

const ARTWORK_TIMEOUT_MS = 8000;
const ARTWORK_MAX_BYTES = 5 * 1024 * 1024;
const ARTWORK_MAX_REDIRECTS = 3;
// SVG can carry scripts, so it is not served from this origin.
const ARTWORK_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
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
  return relayDropbox(url, request, disposition, fetchImpl);
}

async function relayDropbox(
  url: string,
  request: { range: string | null; signal?: AbortSignal },
  disposition: (url: string) => string,
  fetchImpl: Fetch,
): Promise<Response> {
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

export interface Pacer {
  take(pieceBytes: number): number | null;
  /** The piece never went out: somebody dropped the answer while it waited. */
  giveBack(pieceBytes: number): void;
}

/** How long a running answer goes on before it is checked again. */
const ASK_AGAIN_MS = 2_000;

/**
 * Counts what an answer really sends, for the admin's traffic figure (the
 * biggest running cost). The declared length would over-count: a seek asks
 * for the rest of the file and drops it after a few pieces, and a HEAD
 * request sends no body. So the bytes are counted as the listener reads
 * them, and recorded once when the answer ends or is dropped. Never breaks
 * playback: a failed count is logged.
 *
 * `onEnd` gets the same number once, also when it is zero. `mayGoOn` is asked
 * every few seconds while the answer runs: one request can be for the whole
 * file, and "no" breaks it off. `pace` says how many milliseconds a piece
 * waits before it goes out, or null when there is no more for this listener.
 * `signal` ends the count for somebody who left before the answer began: then
 * nobody reads the body, and nobody cancels it either.
 */
export function counted(
  workspaceId: string,
  response: Response,
  {
    onEnd,
    mayGoOn,
    pace,
    signal,
  }: {
    onEnd?: (bytes: number) => Promise<void>;
    mayGoOn?: (bytes: number) => Promise<boolean>;
    pace?: Pacer;
    signal?: AbortSignal;
  } = {},
): Response {
  if (!response.body || (response.status !== 200 && response.status !== 206)) return response;
  const source = response.body.getReader();
  let bytes = 0;
  let recorded = false;
  let stopWaiting = () => {};
  let askedAt = performance.now();
  const record = async () => {
    if (recorded) return;
    recorded = true;
    await Promise.all([
      bytes > 0 && addServedBytes(workspaceId, bytes, new Date()),
      onEnd?.(bytes),
    ]).catch((error: unknown) => {
      log.warn("could not count served audio", { error });
    });
  };
  const drop = async (reason?: unknown) => {
    const ended = record();
    stopWaiting();
    await ended;
    await source.cancel(reason);
  };
  const gone = () => void drop().catch(() => undefined);
  if (signal?.aborted) gone();
  else signal?.addEventListener("abort", gone, { once: true });
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          if (mayGoOn && performance.now() - askedAt >= ASK_AGAIN_MS) {
            askedAt = performance.now();
            if (!(await mayGoOn(bytes))) {
              await source.cancel();
              throw new Error("no longer allowed");
            }
          }
          const chunk = await source.read();
          if (chunk.done) {
            await record();
            controller.close();
            return;
          }
          const waitMs = pace ? pace.take(chunk.value.byteLength) : 0;
          if (waitMs === null) {
            await source.cancel();
            throw new Error("no longer allowed");
          }
          if (waitMs > 0) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, waitMs);
              stopWaiting = () => {
                clearTimeout(timer);
                resolve();
              };
            });
            // Dropped meanwhile: this piece never went out.
            if (recorded) return pace?.giveBack(chunk.value.byteLength);
          }
          bytes += chunk.value.byteLength;
          controller.enqueue(chunk.value);
        } catch (error) {
          await record();
          controller.error(error);
        }
      },
      cancel: drop,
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
    /** Which track of a release (`track`); left out for a single track. */
    track?: string | null;
    /** The page's signed session (`s`), sent when the link has a play limit. */
    signedSessionId?: string | null;
    /** The page offered the MP3 copy of the upload (`copy=1`). */
    copyWanted?: boolean;
    /** The page opened on the track's Dropbox link (`link=1`). */
    linkWanted?: boolean;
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
  const linkTrack = await requestedTrack(link, input.track);
  // Once the track is out, its private audio is gone from every link (release day).
  if (!linkTrack || linkTrack.released) return unavailableResponse();
  return streamTrackAudio(link.workspaceId, linkTrack.trackId, input, fetchImpl);
}

/**
 * One track's sound, once the caller checked that the visitor may hear it: the
 * MP3 of its upload, or the Dropbox file relayed so its link never leaves.
 * Until that MP3 is there, the Dropbox file stands in for the upload. A page
 * opened in that time goes on with it for a day after the MP3 arrived.
 */
export async function streamTrackAudio(
  workspaceId: string,
  trackId: string,
  input: {
    range: string | null;
    copyWanted?: boolean;
    linkWanted?: boolean;
    signal?: AbortSignal;
    now?: Date;
  },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  const upload = await getTrackStreamFile(workspaceId, trackId);
  const file = upload && listenerFile(upload);
  if (upload && !input.linkWanted) {
    // Without `copy=1` the page opened on something else than the copy.
    const openedOnIt = file && (file.storageKey !== upload.streamKey || input.copyWanted);
    if (!openedOnIt) return unavailableResponse();
    return counted(workspaceId, await audioResponse(file, input.range));
  }
  if (file) {
    const since = await uploadStoredAt(file.storageKey);
    if (!since || !mayKeepStreamLink(since, input.now ?? new Date())) return unavailableResponse();
  }
  const linked = await getStreamAsset(workspaceId, trackId);
  return counted(workspaceId, await relayAsset(linked, input, () => "inline", fetchImpl));
}

/**
 * The track a request may have: only ever one of the link's own. Asking for
 * any other is answered like a closed link.
 */
async function requestedTrack(link: OpenListenLink, track: string | null | undefined) {
  const trackId = trackParam(track);
  return trackId === undefined ? null : getLinkTrack(link.workspaceId, link.id, trackId);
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

/**
 * The answer when a recipient's own copy could not be made. Someone who
 * pressed the button gets a page that says so; a program resuming a download
 * gets a 503. Neither ever gets the unmarked file.
 */
export function notPreparedResponse(
  /** The page that says so, such as `/l/{token}/download/retry`. */
  retryPath: string,
  request: { range: string | null; headers?: Headers },
): Response {
  const pressed =
    request.range === null && (request.headers?.get("accept") ?? "").includes("text/html");
  return pressed
    ? new Response(null, {
        status: 303,
        headers: { Location: retryPath, "Cache-Control": "no-store" },
      })
    : new Response(null, {
        status: 503,
        headers: { "Retry-After": "60", "Cache-Control": "no-store" },
      });
}

/** The file behind a download grant that /download handed out. */
export async function streamDownloadFile(
  input: {
    token: string;
    /** Which track of a release (`track`); left out for a single track. */
    track?: string | null;
    expires: string | null;
    signature: string | null;
    range: string | null;
    /** Written into the file's comment tag, in the recipient's language. */
    tagComment?: string;
    headers?: Headers;
    signal?: AbortSignal;
    now?: Date;
  },
  deps: MarkingDeps = {},
): Promise<Response> {
  const link = await openListenLink(input.token, input.now);
  if (!link?.allowDownload) return unavailableResponse();
  const trackId = trackParam(input.track);
  if (trackId === undefined) return unavailableResponse();
  if (!verifyDownload({ linkId: link.id, trackId }, input, input.now)) return unavailableResponse();
  // A grant handed out before release does not outlive it.
  if ((await getLinkTrack(link.workspaceId, link.id, trackId))?.released !== false) {
    return unavailableResponse();
  }
  const details = await getDownloadTrackDetails(link.workspaceId, link.id, trackId);
  if (!details) return unavailableResponse();
  return sendDownloadFile(
    {
      workspaceId: link.workspaceId,
      owner: { listenLinkId: link.id },
      details,
      retryPath: `/l/${input.token}/download/retry`,
      ...input,
    },
    deps,
  );
}

/**
 * The person's own copy of a track, once the caller checked the grant: marked
 * when this server marks files, and never the unmarked file when marking
 * failed.
 */
export async function sendDownloadFile(
  input: {
    workspaceId: string;
    owner: MarkOwner;
    details: DownloadTrackDetails;
    retryPath: string;
    range: string | null;
    tagComment?: string;
    headers?: Headers;
    signal?: AbortSignal;
  },
  deps: MarkingDeps = {},
): Promise<Response> {
  const { workspaceId, details } = input;
  const source = await loadDownloadSource(workspaceId, details.trackId);
  if (!source) return unavailableResponse();

  const prepared = await prepareDownload(
    { workspaceId, owner: input.owner, trackId: details.trackId, source },
    deps,
  );
  if (prepared.kind === "failed") return notPreparedResponse(input.retryPath, input);
  const sendFile = async (file: DownloadFile, fileName?: string) =>
    counted(
      workspaceId,
      await taggedDownloadResponse(
        file,
        { ...details, label: null, comment: input.tagComment ?? null },
        input.range,
        fileName,
      ),
    );
  if (prepared.kind === "marked") {
    return source.kind === "dropbox"
      ? sendFile(prepared.file, markedFileName(source.fileName, prepared.file.format))
      : sendFile(prepared.file);
  }
  if (prepared.file !== null) return sendFile(prepared.file);
  if (source.kind === "upload") return unavailableResponse();
  return counted(
    workspaceId,
    await relayDropbox(
      source.url,
      input,
      () => attachmentDisposition(source.fileName),
      deps.fetchImpl ?? fetch,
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
  input: { token: string; track?: string | null; now?: Date },
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  const link = await openListenLink(input.token, input.now);
  if (!link) return unavailableResponse();
  const linkTrack = await requestedTrack(link, input.track);
  return serveArtwork(linkTrack?.artworkUrl ?? null, fetchImpl);
}

/** A track's artwork from this origin, for a page that may show it. */
export async function serveArtwork(
  artworkUrl: string | null,
  fetchImpl: Fetch = fetch,
): Promise<Response> {
  if (!artworkUrl) return unavailableResponse();
  let artwork: Awaited<ReturnType<typeof fetchArtwork>>;
  try {
    artwork = await fetchArtwork(artworkUrl, fetchImpl);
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
