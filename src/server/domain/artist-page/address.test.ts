import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ADDRESS_HELD_DAYS, addressProblem, readAddress, stillLeadsOn } from "./address";

describe("readAddress", () => {
  it.each([
    ["novalights", "novalights"],
    ["  NovaLights ", "novalights"],
    ["@nova.lights", "nova.lights"],
    ["https://linktrack.app/@nova-lights", "nova-lights"],
    ["linktrack.app/@nova_lights/", "nova_lights"],
    ["303", "303"],
  ])("takes %j as %s", (typed, address) => {
    expect(readAddress(typed)).toEqual({ ok: true, address });
  });

  it.each([
    ["", "required"],
    ["@", "required"],
    ["ab", "length"],
    ["a".repeat(31), "length"],
    ["nova lights", "characters"],
    ["nova/lights", "characters"],
    ["nova@example.com", "characters"],
    ["nóva", "characters"],
    // A Cyrillic "а" looks like the Latin one.
    ["nov\u0430", "characters"],
    ["נובה", "characters"],
    [".nova", "edges"],
    ["nova.", "edges"],
    ["-nova", "edges"],
    ["nova_", "edges"],
  ])("refuses %j: %s", (typed, error) => {
    expect(readAddress(typed)).toEqual({ ok: false, error });
  });
});

describe("names nobody may have", () => {
  const src = new URL("../../../app/", import.meta.url);
  const topLevel = (folder: URL): string[] =>
    readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap(({ name }) =>
        name.startsWith("(") ? topLevel(new URL(`${name}/`, folder)) : [name],
      );

  it("has every page of the app on the list", () => {
    const pages = topLevel(src).filter((name) => name.length >= 3);
    expect(pages).toContain("dashboard");
    expect(pages).toContain("sign-in");
    expect(pages.filter((name) => addressProblem(name) === null)).toEqual([]);
  });

  it.each([
    "linktrack",
    "link-track",
    "l1nktrack",
    "linktrack.official",
    "the_linktrack",
    "iinktrack",
    "linktrak",
    "admin",
    "adm1n",
    "a.d.m.i.n",
    "support",
    "supp0rt",
    "support-team",
    "nova.support",
    "moderator",
    "signin",
    "security",
    "nova.rsc",
    "nova.lights.rsc",
    "api",
    "www",
  ])("refuses %s", (name) => {
    expect(addressProblem(name)).toBe("refused");
  });

  it.each(["badminton", "nova.official", "tracklink", "linkin", "djhelper", "homemade", "planet"])(
    "has nothing against %s",
    (name) => {
      expect(addressProblem(name)).toBeNull();
    },
  );
});

describe("an address that was changed", () => {
  const now = new Date("2027-04-01T12:00:00Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  it("leads to the new one for 90 days", () => {
    expect(ADDRESS_HELD_DAYS).toBe(90);
    expect(stillLeadsOn(daysAgo(0), now)).toBe(true);
    expect(stillLeadsOn(daysAgo(89.9), now)).toBe(true);
    expect(stillLeadsOn(daysAgo(90), now)).toBe(false);
  });
});
