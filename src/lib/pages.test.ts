import { describe, expect, it } from "vitest";
import { pageWindow } from "./pages";

describe("pageWindow", () => {
  it("says which items a page shows", () => {
    expect(pageWindow(43, 1, 20)).toEqual({
      page: 1,
      pageCount: 3,
      offset: 0,
      from: 1,
      to: 20,
      total: 43,
    });
    expect(pageWindow(43, 3, 20)).toMatchObject({ page: 3, offset: 40, from: 41, to: 43 });
  });

  it("does not add an empty last page", () => {
    expect(pageWindow(40, 1, 20).pageCount).toBe(2);
  });

  it("falls back to the nearest page that exists", () => {
    expect(pageWindow(43, 99, 20).page).toBe(3);
    for (const page of [0, -4, Number.NaN, 1.5]) expect(pageWindow(43, page, 20).page).toBe(1);
  });

  it("keeps one empty page for an empty list", () => {
    expect(pageWindow(0, 1, 20)).toMatchObject({ page: 1, pageCount: 1, from: 0, to: 0 });
  });
});
