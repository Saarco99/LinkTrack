import { describe, expect, it } from "vitest";
import { GENRES, knownGenres } from "./genres";
import { listenerProfileInputSchema, signsUpAsListener } from "./listener-profile";
import { poolOpenTo } from "./pool-access";

const input = { publicName: " Mara ", role: "dj", genres: ["techno", "house", "techno"] };

describe("a listener's profile", () => {
  it("keeps each genre once, in the order of the list", () => {
    expect(listenerProfileInputSchema.parse(input)).toEqual({
      publicName: "Mara",
      role: "dj",
      genres: ["house", "techno"],
    });
  });

  it.each([
    ["no name", { publicName: "  " }, "required"],
    ["a long name", { publicName: "a".repeat(61) }, "tooLong"],
    ["markup", { publicName: "<b>Mara</b>" }, "invalidCharacters"],
    ["no role", { role: "" }, "required"],
  ])("refuses %s", (_name, change, message) => {
    const parsed = listenerProfileInputSchema.safeParse({ ...input, ...change });
    expect(parsed.error?.issues[0]?.message).toBe(message);
  });

  it("refuses a genre that is not on the list, and leaves out one that was taken off it", () => {
    expect(listenerProfileInputSchema.safeParse({ ...input, genres: ["polka"] }).success).toBe(
      false,
    );
    expect(knownGenres(["polka", "house"])).toEqual(["house"]);
    expect(new Set(GENRES).size).toBe(GENRES.length);
  });
});

it("a sign-up is a listener's only when it says so", () => {
  expect(signsUpAsListener({ side: "listener", name: "Mara" })).toBe(true);
  for (const sent of [undefined, null, "listener", {}, { side: "artist" }, { side: true }]) {
    expect(signsUpAsListener(sent)).toBe(false);
  }
});

describe("who the pool exists for", () => {
  const testers = ["mara@example.com"];
  it.each([
    ["off", "mara@example.com", false],
    ["testers", " Mara@Example.com ", true],
    ["testers", "theo@example.com", false],
    ["open", "theo@example.com", true],
  ] as const)("%s, %s: %s", (mode, email, open) => {
    expect(poolOpenTo(email, { mode, testers })).toBe(open);
  });
});
