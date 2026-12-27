import { describe, expect, it } from "vitest";
import {
  duplicateRules,
  emailMatchKey,
  findDuplicatePairs,
  handleMatchKey,
  nameMatchKey,
  pairKey,
  tellApart,
  type DuplicateCandidate,
} from "./duplicates";

let next = 0;
function contact(overrides: Partial<DuplicateCandidate> = {}): DuplicateCandidate {
  next += 1;
  return {
    id: `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`,
    name: `Person ${next}`,
    alias: null,
    emailNormalized: null,
    soundcloudUrlNormalized: null,
    instagramHandle: null,
    whatsappNumber: null,
    ...overrides,
  };
}

describe("emailMatchKey", () => {
  it("drops +tags everywhere and dots on Gmail", () => {
    expect(emailMatchKey("dj.nova+promos@gmail.com")).toBe("djnova@gmail.com");
    expect(emailMatchKey("djnova@googlemail.com")).toBe("djnova@gmail.com");
    expect(emailMatchKey("dj.nova+label@example.com")).toBe("dj.nova@example.com");
    expect(emailMatchKey("nova@example.com")).toBe("nova@example.com");
  });
});

describe("nameMatchKey", () => {
  it("ignores case, accents, spacing and a leading DJ", () => {
    expect(nameMatchKey("DJ Növa Lights")).toBe("novalights");
    expect(nameMatchKey("nova-lights")).toBe("novalights");
    expect(nameMatchKey("The Nova Lights")).toBe("novalights");
  });

  it("refuses keys too short to mean anything", () => {
    expect(nameMatchKey("DJ Al")).toBeNull();
    expect(nameMatchKey("--")).toBeNull();
  });
});

describe("handleMatchKey", () => {
  it("ignores dots, dashes and underscores", () => {
    expect(handleMatchKey("nova.lights")).toBe("novalights");
    expect(handleMatchKey("nova_lights")).toBe("novalights");
    expect(handleMatchKey("ab")).toBeNull();
  });
});

describe("findDuplicatePairs", () => {
  it("pairs Gmail spellings of one address", () => {
    const a = contact({ emailNormalized: "dj.nova@gmail.com" });
    const b = contact({ emailNormalized: "djnova+promo@gmail.com" });
    expect(findDuplicatePairs([a, b])).toEqual([{ a: a.id, b: b.id, reasons: ["email"] }]);
  });

  it("pairs the same name, alias included", () => {
    const a = contact({ name: "Nova Lights" });
    const b = contact({ name: "Someone", alias: "DJ Nova Lights" });
    expect(findDuplicatePairs([a, b])).toEqual([{ a: a.id, b: b.id, reasons: ["name"] }]);
  });

  it("pairs a SoundCloud permalink with the same Instagram handle", () => {
    const a = contact({ soundcloudUrlNormalized: "https://soundcloud.com/nova-lights" });
    const b = contact({ instagramHandle: "nova.lights" });
    expect(findDuplicatePairs([a, b])).toEqual([{ a: a.id, b: b.id, reasons: ["handle"] }]);
  });

  it("finds the same WhatsApp number on two contacts", () => {
    const a = contact({ whatsappNumber: "+447700900123" });
    const b = contact({ whatsappNumber: "+447700900123" });
    const c = contact({ whatsappNumber: "+447700900124" });
    expect(findDuplicatePairs([a, b, c])).toEqual([{ a: a.id, b: b.id, reasons: ["phone"] }]);
  });

  it("lists every reason once and puts the strongest pairs first", () => {
    const a = contact({ name: "Nova", emailNormalized: "nova@gmail.com", instagramHandle: "nova" });
    const b = contact({ name: "NOVA", emailNormalized: "n.o.v.a@gmail.com", alias: "Nova" });
    const c = contact({ name: "Kite Runner" });
    const d = contact({ name: "kite runner" });
    expect(findDuplicatePairs([c, d, a, b])).toEqual([
      { a: a.id, b: b.id, reasons: ["email", "name"] },
      { a: c.id, b: d.id, reasons: ["name"] },
    ]);
  });

  it("leaves out pairs the artist dismissed", () => {
    const a = contact({ name: "Nova Lights" });
    const b = contact({ name: "Nova Lights" });
    expect(findDuplicatePairs([a, b], new Set([pairKey(b.id, a.id)]))).toEqual([]);
  });

  it("ignores names so common they match a crowd", () => {
    const crowd = Array.from({ length: duplicateRules.maxGroupSize + 1 }, () =>
      contact({ name: "Info" }),
    );
    expect(findDuplicatePairs(crowd)).toEqual([]);
  });

  it("finds nothing among different people", () => {
    expect(
      findDuplicatePairs([
        contact({ name: "Nova", emailNormalized: "nova@example.com" }),
        contact({ name: "Kite", emailNormalized: "kite@example.com" }),
      ]),
    ).toEqual([]);
  });
});

describe("tellApart", () => {
  it("names each side by the first thing the other does not share", () => {
    expect(tellApart(["sam@example.com", "x"], ["sam.two@example.com", "y"])).toEqual([
      "sam@example.com",
      "sam.two@example.com",
    ]);
  });

  it("skips what both have, such as one WhatsApp number", () => {
    expect(tellApart([null, "+44 7700 900123", "house"], [null, "+44 7700 900123", ""])).toEqual([
      "house",
      null,
    ]);
  });

  it("uses what only one side has", () => {
    expect(tellApart(["sam@example.com", null], [null, "sam.twin"])).toEqual([
      "sam@example.com",
      "sam.twin",
    ]);
  });
});
