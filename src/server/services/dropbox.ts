import "server-only";

export type Fetch = typeof fetch;

/** Waiting longer for the first byte than this means the host is not answering. */
const UPSTREAM_HEADERS_TIMEOUT_MS = 15_000;
// Dropbox answers raw=1 with a redirect to its content host (PROJECT_CONTEXT §3.4).
const DROPBOX_HOST = /(?:^|\.)(?:dropbox\.com|dropboxusercontent\.com)$/i;

export type UpstreamFailure = "unreachable" | "status" | "not_audio" | "foreign_host";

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
