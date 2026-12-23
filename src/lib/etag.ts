/**
 * Whether a request's If-None-Match names this ETag. A proxy in front of the
 * app may weaken it (`W/"…"`) or tag the compressed copy (`"…-gzip"`, as
 * Caddy's encode and Apache's mod_deflate do); the body is the same, so those
 * count as a match too. Strong comparison would answer 200 every time there.
 */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const wanted = opaque(etag);
  return ifNoneMatch.split(",").some((candidate) => {
    const tag = candidate.trim();
    return tag === "*" || opaque(tag) === wanted;
  });
}

const ENCODINGS = /-(?:gzip|br|zstd|deflate)$/;

function opaque(tag: string): string {
  const value = tag.startsWith("W/") ? tag.slice(2) : tag;
  const inner = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  return inner.replace(ENCODINGS, "");
}
