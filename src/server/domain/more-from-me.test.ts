import { describe, expect, it } from "vitest";
import { isEmptyMoreFromMe, moreFromMeLimits, moreFromMeSchema } from "./more-from-me";

describe("moreFromMeSchema", () => {
  it("takes a press kit and up to three released tracks", () => {
    const input = {
      pressKit: "https://example.com/press",
      released: [
        { title: "Harbour Lights", url: "https://example.com/harbour" },
        { title: "Slow Tide", url: "https://example.com/tide" },
        { title: "Night Drive", url: "https://example.com/drive" },
      ],
    };
    expect(moreFromMeSchema.parse(input)).toEqual(input);
  });

  it("adds https:// to a link copied without it, and trims titles", () => {
    expect(
      moreFromMeSchema.parse({
        pressKit: " example.com/press ",
        released: [{ title: "  Slow Tide ", url: "example.com/tide" }],
      }),
    ).toEqual({
      pressKit: "https://example.com/press",
      released: [{ title: "Slow Tide", url: "https://example.com/tide" }],
    });
  });

  it("treats an empty press kit and empty rows as nothing", () => {
    expect(moreFromMeSchema.parse({ pressKit: "", released: [{ title: " ", url: "" }] })).toEqual({
      pressKit: null,
      released: [],
    });
  });

  it("refuses links that are not https", () => {
    for (const url of [
      "http://example.com/a",
      "javascript:alert(1)",
      "data:text/html,hi",
      "ftp://example.com/a",
      "not a link",
    ]) {
      expect(moreFromMeSchema.safeParse({ pressKit: url, released: [] }).success, url).toBe(false);
      expect(
        moreFromMeSchema.safeParse({ pressKit: "", released: [{ title: "A", url }] }).success,
        url,
      ).toBe(false);
    }
  });

  it("refuses a fourth track, a title without a link and a link without a title", () => {
    const row = { title: "A", url: "https://example.com/a" };
    expect(
      moreFromMeSchema.safeParse({ pressKit: "", released: [row, row, row, row] }).success,
    ).toBe(false);
    const titleOnly = moreFromMeSchema.safeParse({
      pressKit: "",
      released: [{ title: "A", url: "" }],
    });
    expect(titleOnly.error?.issues[0]).toMatchObject({
      path: ["released", 0, "url"],
      message: "required",
    });
    const linkOnly = moreFromMeSchema.safeParse({
      pressKit: "",
      released: [{ title: "", url: row.url }],
    });
    expect(linkOnly.error?.issues[0]).toMatchObject({
      path: ["released", 0, "title"],
      message: "required",
    });
  });

  it("refuses very long titles and links", () => {
    const long = { title: "x".repeat(moreFromMeLimits.titleMax + 1), url: "https://example.com" };
    expect(moreFromMeSchema.safeParse({ pressKit: "", released: [long] }).success).toBe(false);
    const longUrl = `https://example.com/${"a".repeat(moreFromMeLimits.urlMax)}`;
    expect(moreFromMeSchema.safeParse({ pressKit: longUrl, released: [] }).success).toBe(false);
  });
});

describe("isEmptyMoreFromMe", () => {
  it("is true only with nothing to show", () => {
    expect(isEmptyMoreFromMe({ pressKit: null, released: [] })).toBe(true);
    expect(isEmptyMoreFromMe({ pressKit: "https://example.com", released: [] })).toBe(false);
  });
});
