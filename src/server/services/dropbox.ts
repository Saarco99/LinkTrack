import "server-only";
import { createHash } from "node:crypto";

export type Fetch = typeof fetch;

/** Waiting longer for the first byte than this means the host is not answering. */
const UPSTREAM_HEADERS_TIMEOUT_MS = 15_000;
// Dropbox answers raw=1 with a redirect to its content host (PROJECT_CONTEXT §3.4).
const DROPBOX_HOST = /(?:^|\.)(?:dropbox\.com|dropboxusercontent\.com)$/i;

export type UpstreamFailure = "unreachable" | "status" | "not_audio" | "foreign_host";

/**
 * Where Dropbox sent each shared link last, so a start or seek costs one trip
 * to Dropbox instead of two (the link answers with a redirect to its content
 * host). Only in this process's memory, never logged, keyed by a hash of the
 * link, and kept for a few minutes: the content address is temporary, and any
 * failure drops it and asks the shared link again. Access to the listening
 * link is still checked on every request before Dropbox is contacted, so
 * revoking a link stops playback exactly as before.
 */
const RESOLVED_TTL_MS = 5 * 60_000;
const RESOLVED_MAX = 500;
type ResolvedLinks = Map<string, { url: string; until: number }>;
// Per fetch implementation, so one that brings its own (such as a test's) never
// reuses addresses another one resolved.
const resolvedByFetch = new WeakMap<Fetch, ResolvedLinks>();

function resolvedLinksFor(fetchImpl: Fetch): ResolvedLinks {
  let links = resolvedByFetch.get(fetchImpl);
  if (!links) {
    links = new Map();
    resolvedByFetch.set(fetchImpl, links);
  }
  return links;
}

function linkKey(url: string): string {
  return createHash("sha256").update(url, "utf8").digest("base64url");
}

function remember(links: ResolvedLinks, key: string, url: string, now: number) {
  links.delete(key);
  if (links.size >= RESOLVED_MAX) {
    const oldest = links.keys().next();
    if (!oldest.done) links.delete(oldest.value);
  }
  links.set(key, { url, until: now + RESOLVED_TTL_MS });
}

type Fetched = { ok: true; response: Response } | { ok: false; failure: UpstreamFailure };

/**
 * Fetches a Dropbox file with the browser's Range, following Dropbox's
 * redirects. A dead or wrong link answers `200 text/html` (spike 2026-12-15),
 * so the content type decides, not the status. The timeout covers the headers
 * only; the body may take as long as the listener's connection needs.
 */
export async function fetchDropbox(
  url: string,
  range: string | null,
  signal: AbortSignal | undefined,
  fetchImpl: Fetch,
  now: number = Date.now(),
): Promise<Fetched> {
  const links = resolvedLinksFor(fetchImpl);
  const key = linkKey(url);
  const known = links.get(key);
  if (known && known.until > now) {
    const direct = await fetchOnce(known.url, range, signal, fetchImpl);
    if (direct.ok || signal?.aborted) return direct;
  }
  links.delete(key);
  const fetched = await fetchOnce(url, range, signal, fetchImpl);
  if (fetched.ok && fetched.response.url && fetched.response.url !== url) {
    remember(links, key, fetched.response.url, now);
  }
  return fetched;
}

async function fetchOnce(
  url: string,
  range: string | null,
  signal: AbortSignal | undefined,
  fetchImpl: Fetch,
): Promise<Fetched> {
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
