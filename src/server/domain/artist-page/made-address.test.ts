import { describe, expect, it } from "vitest";
import { addressProblem } from "./address";
import { addressFromName } from "./made-address";

describe("addressFromName", () => {
  it.each([
    ["Nova Lights", "nova-lights-4827"],
    ["  DJ  Nóva & The Büro! ", "dj-nova-the-buro-4827"],
    ["Søren Łódź", "soren-lodz-4827"],
    ["Straße", "strasse-4827"],
    ["Nova's", "novas-4827"],
    ["303", "303-4827"],
    ["Ｎｏｖａ", "nova-4827"],
    ["DJ נובה", "dj-4827"],
    // No Latin letter at all.
    ["נובה לייטס", "artist-4827"],
    ["Нова", "artist-4827"],
    ["星", "artist-4827"],
    ["🎵", "artist-4827"],
    ["", "artist-4827"],
    // Names nobody may have.
    ["LinkTrack", "artist-4827"],
    ["Nova Support", "artist-4827"],
  ])("makes of %j the address %s", (name, address) => {
    expect(addressFromName(name, 4827)).toBe(address);
  });

  it("is short enough, and has no dash before the one of the number", () => {
    const long = addressFromName("The Very Long Name of an Orchestra", 12345678);
    expect(long).toBe("the-very-long-name-of-12345678");
    expect(long.length).toBeLessThanOrEqual(30);
    expect(addressProblem(long)).toBeNull();
  });
});
