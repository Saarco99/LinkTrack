import { describe, expect, it } from "vitest";
import { largeArtworkUrl, trackDetailsFromOEmbed } from "./soundcloud-import";

describe("trackDetailsFromOEmbed", () => {
  it("splits a label upload into artist, title and version", () => {
    expect(
      trackDetailsFromOEmbed({
        title: "Nova Lights - Night Drive (Extended Mix) by Example Records",
        author_name: "Example Records",
        thumbnail_url: "https://i1.sndcdn.com/artworks-abc-large.jpg",
        description: "  Out soon.  ",
      }),
    ).toEqual({
      title: "Night Drive",
      version: "Extended Mix",
      artistDisplay: "Nova Lights",
      artworkUrl: "https://i1.sndcdn.com/artworks-abc-t500x500.jpg",
      notes: "Out soon.",
    });
  });

  it("keeps an artist's own upload as it is", () => {
    expect(
      trackDetailsFromOEmbed({ title: "Night Drive by Nova Lights", author_name: "Nova Lights" }),
    ).toMatchObject({ title: "Night Drive", version: "", artistDisplay: "" });
  });

  it("keeps brackets that are not a version, and drops a premiere tag", () => {
    expect(
      trackDetailsFromOEmbed({ title: "PREMIERE: Night Drive (feat. Juno)", author_name: "X" }),
    ).toMatchObject({ title: "Night Drive (feat. Juno)", version: "" });
    expect(
      trackDetailsFromOEmbed({ title: "[Premiere] Wren Sample – Tide [Juno Remix]" }),
    ).toMatchObject({ artistDisplay: "Wren Sample", title: "Tide", version: "Juno Remix" });
  });

  it("copes with missing fields and clips long ones", () => {
    expect(trackDetailsFromOEmbed({})).toEqual({
      title: "",
      version: "",
      artistDisplay: "",
      artworkUrl: "",
      notes: "",
    });
    expect(trackDetailsFromOEmbed({ title: "x".repeat(300) }).title).toHaveLength(200);
  });
});

describe("largeArtworkUrl", () => {
  it("accepts SoundCloud's image host over https only", () => {
    expect(largeArtworkUrl("https://i1.sndcdn.com/artworks-a-t500x500.jpg")).toBe(
      "https://i1.sndcdn.com/artworks-a-t500x500.jpg",
    );
    expect(largeArtworkUrl("http://i1.sndcdn.com/artworks-a-large.jpg")).toBe("");
    expect(largeArtworkUrl("https://evil.example.com/artworks-a-large.jpg")).toBe("");
    expect(largeArtworkUrl("not a url")).toBe("");
    expect(largeArtworkUrl(null)).toBe("");
  });
});
