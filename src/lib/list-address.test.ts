import { describe, expect, it } from "vitest";
import { firstParam, listAddress } from "./list-address";

describe("listAddress", () => {
  it("keeps the search on every page and leaves out what is empty", () => {
    expect(listAddress("/tracks", { archived: "1", q: "Night & Day", page: 3 })).toBe(
      "/tracks?archived=1&q=Night+%26+Day&page=3",
    );
    expect(listAddress("/tracks", { archived: "", q: "", page: 1 })).toBe("/tracks");
  });
});

describe("firstParam", () => {
  it("takes the first of a parameter that is there twice", () => {
    expect(firstParam(["a", "b"])).toBe("a");
    expect(firstParam("a")).toBe("a");
    expect(firstParam(undefined)).toBeUndefined();
  });
});
