import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextareaField } from "./form-field";
import { useHydrated } from "./use-hydrated";

vi.mock("./use-hydrated", () => ({ useHydrated: vi.fn() }));

function render(props: Partial<Parameters<typeof TextareaField>[0]> = {}): string {
  return renderToStaticMarkup(createElement(TextareaField, { id: "bio", label: "Bio", ...props }));
}

const readOnly = /<textarea[^>]* readonly=""/i;

describe("TextareaField", () => {
  describe("before React takes the page over", () => {
    beforeEach(() => vi.mocked(useHydrated).mockReturnValue(false));

    it("is read-only when it has starting text, which React would put back over typing", () => {
      expect(render({ defaultValue: "Old bio" })).toMatch(readOnly);
      expect(render({ value: "Old bio", onChange: () => {} })).toMatch(readOnly);
    });

    it("stays editable when empty, because React keeps what was typed there", () => {
      expect(render()).not.toMatch(readOnly);
      expect(render({ defaultValue: "" })).not.toMatch(readOnly);
    });
  });

  describe("once React has taken the page over", () => {
    beforeEach(() => vi.mocked(useHydrated).mockReturnValue(true));

    it("is editable", () => {
      expect(render({ defaultValue: "Old bio" })).not.toMatch(readOnly);
    });

    it("keeps a read-only the caller asked for", () => {
      expect(render({ defaultValue: "Old bio", readOnly: true })).toMatch(readOnly);
      expect(render({ readOnly: true })).toMatch(readOnly);
    });
  });
});
