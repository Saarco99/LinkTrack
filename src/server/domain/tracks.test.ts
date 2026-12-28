import { describe, expect, it } from "vitest";
import { fieldErrorsOf } from "@/lib/form";
import { formatDuration, parseDuration, trackLengthSeconds } from "./track-length";
import { trackInputSchema } from "./tracks";

function errorsOf(input: Record<string, string>) {
  const result = trackInputSchema.safeParse(input);
  if (result.success) throw new Error("expected validation to fail");
  return fieldErrorsOf(result.error);
}

describe("parseDuration and formatDuration", () => {
  it("reads seconds, m:ss and h:mm:ss", () => {
    expect(parseDuration("225")).toBe(225);
    expect(parseDuration("3:45")).toBe(225);
    expect(parseDuration(" 1:02:03 ")).toBe(3723);
    expect(parseDuration("0:00")).toBe(0);
  });

  it("refuses anything else", () => {
    for (const value of ["", "3:75", "1:2:3:4", "-5", "3.5", "a:bc", "1:60:00", "12345"]) {
      expect(parseDuration(value)).toBeUndefined();
    }
  });

  it("formats back to what an artist would type", () => {
    expect(formatDuration(225)).toBe("3:45");
    expect(formatDuration(5)).toBe("0:05");
    expect(formatDuration(3723)).toBe("1:02:03");
    for (const seconds of [0, 59, 60, 3599, 3600, 7322]) {
      expect(parseDuration(formatDuration(seconds))).toBe(seconds);
    }
  });
});

describe("trackLengthSeconds", () => {
  it("takes the artist's own number first", () => {
    expect(trackLengthSeconds(225, 300_000)).toBe(225);
  });

  it("falls back to the uploaded file's length, in whole seconds", () => {
    expect(trackLengthSeconds(null, 300_000)).toBe(300);
    expect(trackLengthSeconds(null, 224_600)).toBe(225);
  });

  it("is unknown with neither", () => {
    expect(trackLengthSeconds(null, null)).toBeNull();
  });
});

describe("trackInputSchema", () => {
  it("needs only a title and defaults the status", () => {
    expect(trackInputSchema.parse({ title: "Night Drive" })).toEqual({
      title: "Night Drive",
      status: "unreleased",
    });
  });

  it("converts numbers, durations and dates", () => {
    expect(
      trackInputSchema.parse({
        title: "Night Drive",
        version: "Extended Mix",
        bpm: "124",
        status: "scheduled",
        releaseDate: "2027-03-01",
        durationSeconds: "6:30",
        highlightSeconds: "2:15",
        artworkUrl: "https://example.com/cover.jpg",
      }),
    ).toMatchObject({
      bpm: 124,
      durationSeconds: 390,
      highlightSeconds: 135,
      releaseDate: "2027-03-01",
    });
  });

  it("returns one error code per field", () => {
    expect(
      errorsOf({
        bpm: "300",
        artworkUrl: "http://example.com/cover.jpg",
        releaseDate: "2027-02-30",
        durationSeconds: "abc",
        status: "leaked",
        notes: "x".repeat(5001),
      }),
    ).toEqual({
      title: "required",
      bpm: "outOfRange",
      artworkUrl: "invalidUrl",
      releaseDate: "invalidDate",
      durationSeconds: "invalidDuration",
      status: "invalidChoice",
      notes: "tooLong",
    });
    expect(errorsOf({ title: "x", bpm: "12a" })).toEqual({ bpm: "invalidNumber" });
    expect(errorsOf({ title: "x", durationSeconds: "0:00" })).toEqual({
      durationSeconds: "invalidDuration",
    });
  });

  it("keeps the highlight inside the track", () => {
    expect(errorsOf({ title: "x", durationSeconds: "3:00", highlightSeconds: "3:00" })).toEqual({
      highlightSeconds: "highlightAfterEnd",
    });
    expect(trackInputSchema.parse({ title: "x", highlightSeconds: "9:00" }).highlightSeconds).toBe(
      540,
    );
  });
});
