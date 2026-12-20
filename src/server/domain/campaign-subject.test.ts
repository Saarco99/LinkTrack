import { describe, expect, it } from "vitest";
import { parseSubjectValue, sameSubject, subjectOf, subjectValue } from "./campaign-subject";

const ID = "0b54a1a2-7d1a-4a6e-9a53-0d2d0a7f3c11";
const OTHER = "1b54a1a2-7d1a-4a6e-9a53-0d2d0a7f3c11";

describe("campaign subjects", () => {
  it("writes and reads a track as its plain id", () => {
    expect(subjectValue({ trackId: ID })).toBe(ID);
    expect(parseSubjectValue(ID)).toEqual({ trackId: ID });
  });

  it("writes and reads a release with a prefix", () => {
    expect(subjectValue({ releaseId: ID })).toBe(`release:${ID}`);
    expect(parseSubjectValue(`release:${ID}`)).toEqual({ releaseId: ID });
  });

  it.each([undefined, null, "", "release:", "release:abc", `track:${ID}`, `release:release:${ID}`])(
    "refuses %s",
    (value) => {
      expect(parseSubjectValue(value)).toBeNull();
    },
  );

  it("reads the subject of a stored campaign", () => {
    expect(subjectOf({ trackId: ID, releaseId: null })).toEqual({ trackId: ID });
    expect(subjectOf({ trackId: null, releaseId: ID })).toEqual({ releaseId: ID });
    expect(() => subjectOf({ trackId: null, releaseId: null })).toThrow();
  });

  it("never takes a track and a release with the same id for the same thing", () => {
    expect(sameSubject({ trackId: ID }, { trackId: ID })).toBe(true);
    expect(sameSubject({ releaseId: ID }, { releaseId: ID })).toBe(true);
    expect(sameSubject({ trackId: ID }, { releaseId: ID })).toBe(false);
    expect(sameSubject({ trackId: ID }, { trackId: OTHER })).toBe(false);
  });
});
