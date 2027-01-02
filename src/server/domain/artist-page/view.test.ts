import { describe, expect, it } from "vitest";
import { directionOf, nameFit, pagePath, publicProfiles } from "./view";

describe("publicProfiles", () => {
  it("keeps one order, and links with https only", () => {
    const links = {
      website: "http://nova.example.com",
      instagram: "https://instagram.com/nova",
      soundcloud: "https://soundcloud.com/nova",
    };
    expect(publicProfiles(links)).toEqual([
      { name: "soundcloud", url: "https://soundcloud.com/nova" },
      { name: "instagram", url: "https://instagram.com/nova" },
    ]);
    expect(publicProfiles({})).toEqual([]);
  });

  it("leaves out what was meant for a few people", () => {
    expect(
      publicProfiles({
        soundcloud: "https://soundcloud.com/nova/night-drive/s-SeCrEt42",
        bandcamp: "https://nova.bandcamp.com",
        website: "https://www.dropbox.com/scl/fi/abc/night-drive.wav?rlkey=key",
      }),
    ).toEqual([{ name: "bandcamp", url: "https://nova.bandcamp.com" }]);
  });
});

describe("directionOf", () => {
  it.each([
    ["Nova Lights", "ltr"],
    ["נובה לייטס", "rtl"],
    ["(303) نوفا", "rtl"],
    ["DJ נובה", "ltr"],
    ["ノヴァ", "ltr"],
    ["303", null],
  ])("%s: %s", (name, direction) => {
    expect(directionOf(name)).toBe(direction);
  });
});

describe("how large the name can be on a big photo", () => {
  /** Width of the longest word at the size it gets, in hundredths of the line. */
  it("makes the longest word fit the line", () => {
    expect(nameFit("Nova Lights").fit).toBeGreaterThan(nameFit("Christopher Wren").fit);
    expect(nameFit("Nova Lights").fit).toBeGreaterThan(nameFit("Новая Светлана").fit);
  });
  it("makes long names smaller as a whole, and short ones not", () => {
    expect(nameFit("Nova Lights").share).toBe(1);
    expect(
      nameFit("Nova Lights and the very long list of friends who play too").share,
    ).toBeLessThan(0.7);
  });
  it("lets writing without spaces break anywhere", () => {
    expect(nameFit("夜明けのドライブと海の音").fit).toBe(nameFit("夜明けの").fit);
  });
  it("gives marks above capital letters more room", () => {
    expect(nameFit("Élan Öst").lead).toBeGreaterThan(nameFit("Elan Ost").lead);
  });
  it("breaks a name at its hyphens", () => {
    expect(nameFit("Anna-Maria").fit).toBe(nameFit("Anna Maria").fit);
  });
  it("has an answer for a name without a letter", () => {
    expect(nameFit("")).toEqual({ fit: 1, share: 1, lead: 0.9 });
  });
});

describe("pagePath", () => {
  it("is the address with the at sign", () => {
    expect(pagePath("nova.lights")).toBe("/@nova.lights");
  });
});
