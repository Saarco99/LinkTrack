import { describe, expect, it } from "vitest";
import { etagMatches } from "./etag";

const ETAG = '"abc123"';

describe("etagMatches", () => {
  it("matches the same tag", () => {
    expect(etagMatches('"abc123"', ETAG)).toBe(true);
  });

  it("matches a tag a proxy weakened", () => {
    expect(etagMatches('W/"abc123"', ETAG)).toBe(true);
  });

  it.each(["gzip", "zstd", "br", "deflate"])("matches the %s copy's tag", (encoding) => {
    expect(etagMatches(`"abc123-${encoding}"`, ETAG)).toBe(true);
    expect(etagMatches(`W/"abc123-${encoding}"`, ETAG)).toBe(true);
  });

  it("finds the tag in a list, and matches a wildcard", () => {
    expect(etagMatches('"other", W/"abc123-gzip"', ETAG)).toBe(true);
    expect(etagMatches("*", ETAG)).toBe(true);
  });

  it("does not match another tag, or none", () => {
    expect(etagMatches('"abc124"', ETAG)).toBe(false);
    expect(etagMatches('"abc123-other"', ETAG)).toBe(false);
    expect(etagMatches('"xabc123"', ETAG)).toBe(false);
    expect(etagMatches("", ETAG)).toBe(false);
    expect(etagMatches(null, ETAG)).toBe(false);
  });
});
