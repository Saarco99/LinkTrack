import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useHydrated } from "./use-hydrated";

function Probe() {
  return createElement("p", null, useHydrated() ? "ready" : "loading");
}

describe("useHydrated", () => {
  it("is false in the server HTML, so controls there start locked", () => {
    expect(renderToStaticMarkup(createElement(Probe))).toBe("<p>loading</p>");
  });
});
