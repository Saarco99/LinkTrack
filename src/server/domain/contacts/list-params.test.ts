import { describe, expect, it } from "vitest";
import { appliedContactFilters, parseContactListParams } from "./list-params";

describe("appliedContactFilters", () => {
  it("names nothing when the list shows everyone", () => {
    expect(appliedContactFilters(parseContactListParams({}))).toEqual([]);
    // The order and the archive are not filters on who is in the list.
    expect(appliedContactFilters(parseContactListParams({ sort: "warm", archived: "1" }))).toEqual(
      [],
    );
  });

  it("names each filter in the order the form shows them", () => {
    expect(
      appliedContactFilters(
        parseContactListParams({
          warm: "1",
          role: "dj",
          genre: "Techno",
          tag: "Close DJs",
          q: "  maya ",
        }),
      ),
    ).toEqual([
      { kind: "query", value: "maya" },
      { kind: "tag", value: "Close DJs" },
      { kind: "genre", value: "Techno" },
      { kind: "role", value: "dj" },
      { kind: "warm" },
    ]);
  });

  it("ignores a role it does not know", () => {
    expect(appliedContactFilters(parseContactListParams({ role: "boss" }))).toEqual([]);
  });
});
