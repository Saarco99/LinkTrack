import { globSync, readFileSync } from "node:fs";
import path from "node:path";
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
  const root = path.resolve(import.meta.dirname, "../..");
  const sources = globSync("src/**/*.tsx", { cwd: root }).map((file) => ({
    file,
    source: readFileSync(path.join(root, file), "utf8"),
  }));
  // The directive may follow comments, in either kind of quotes.
  const isClient = (source: string) =>
    /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*(["'])use client\1/.test(source);
  const usesActionState = (source: string) => /\buseActionState\b/.test(source);

  it("reads the real source files", () => {
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.some(({ source }) => isClient(source) && usesActionState(source))).toBe(true);
  });

  it("spots the directive however it is written", () => {
    expect(isClient('"use client";')).toBe(true);
    expect(isClient("// Notes\n/* more */\n'use client';")).toBe(true);
    expect(isClient('import x from "y";\n"use client";')).toBe(false);
  });

  it("is never bound inside a Client Component, where a form sent without JavaScript hangs", () => {
    const boundInClient = sources
      .filter(({ source }) => isClient(source))
      .filter(
        ({ source }) =>
          (usesActionState(source) && /\w+Action\.bind\(/.test(source)) ||
          /<form\b[^>]*\baction=\{\s*\w+\.bind\(/.test(source),
      )
      .map(({ file }) => file);
    expect(boundInClient).toEqual([]);
  });
});
