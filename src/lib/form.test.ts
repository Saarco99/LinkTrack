import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fieldErrorsOf, readForm } from "./form";

describe("readForm", () => {
  it("trims, drops blanks from the input, and keeps what was typed", () => {
    const formData = new FormData();
    formData.set("title", "  Night Drive ");
    formData.set("genre", "   ");
    formData.set("ignored", "x");
    formData.set("file", new Blob(["x"]));
    expect(readForm(formData, ["title", "genre", "missing", "file"])).toEqual({
      values: { title: "  Night Drive ", genre: "   " },
      input: { title: "Night Drive" },
    });
  });
});

describe("fieldErrorsOf", () => {
  it("keeps the first code per top-level field", () => {
    const schema = z.object({
      title: z.string().min(3, { error: "tooShort" }).regex(/^a/, { error: "badStart" }),
      nested: z.object({ inner: z.string({ error: "required" }) }),
    });
    const result = schema.safeParse({ title: "x", nested: {} });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrorsOf(result.error)).toEqual({ title: "tooShort", nested: "required" });
    }
  });
});

describe("FormAction", () => {
  it("is never bound inside a Client Component, where a form sent without JavaScript hangs", () => {
    const boundInClient = globSync("src/**/*.tsx").filter((file) => {
      const source = readFileSync(file, "utf8");
      return (
        source.startsWith('"use client"') &&
        /useActionState(?:<[^>]*>)?\(\s*\w+\.bind\(/.test(source)
      );
    });
    expect(boundInClient).toEqual([]);
  });
});
