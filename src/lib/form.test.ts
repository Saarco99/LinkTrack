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
  const isClient = (source: string) => {
    let rest = source.trimStart();
    for (;;) {
      const end = rest.startsWith("//") ? "\n" : rest.startsWith("/*") ? "*/" : null;
      if (end === null) return /^(["'])use client\1/.test(rest);
      const at = rest.indexOf(end, 2);
      if (at === -1) return false;
      rest = rest.slice(at + end.length).trimStart();
    }
  };
  const usesActionState = (source: string) => /\buseServerAction\b/.test(source);

  it("reads the real source files", () => {
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.some(({ source }) => isClient(source) && usesActionState(source))).toBe(true);
  });

  it("spots the directive however it is written", () => {
    expect(isClient('"use client";')).toBe(true);
    expect(isClient("// Notes\n/* more */\n'use client';")).toBe(true);
    expect(isClient("/* never closed 'use client'")).toBe(false);
    expect(isClient('import x from "y";\n"use client";')).toBe(false);
  });

  it("never runs bare, or a phone without a connection loses the page", () => {
    // useServerAction and ActionForm catch a request that gets no answer.
    const bare = sources.filter(
      ({ source }) =>
        /\buseActionState\b/.test(source) ||
        (!isClient(source) && /<form\b[^>]*\baction=\{/.test(source)),
    );
    expect(bare.map(({ file }) => file)).toEqual([]);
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

/**
 * Each `<form …>` opening tag as written, with the code inside `{…}` and any
 * comments taken out, so an arrow's `>` or a word in a comment cannot end or
 * fake an attribute.
 */
function formTags(source: string): string[] {
  const tags: string[] = [];
  for (const match of source.matchAll(/<form(?=[\s>])/g)) {
    let tag = "";
    let depth = 0;
    let quote: string | null = null;
    for (let i = match.index + "<form".length; i < source.length; i++) {
      const char = source[i];
      if (depth > 0) {
        if (char === "{") depth++;
        else if (char === "}") depth--;
      } else if (quote) {
        if (char === quote) quote = null;
        tag += char;
      } else if (source.startsWith("//", i)) {
        // Stops before the line break, which stays in the tag.
        i = source.indexOf("\n", i) - 1;
        if (i < 0) break;
      } else if (source.startsWith("/*", i)) {
        i = source.indexOf("*/", i) + 1;
        if (i < 1) break;
      } else if (char === "{") {
        depth = 1;
        tag += "{}";
      } else if (char === ">") {
        break;
      } else {
        if (char === '"' || char === "'") quote = char;
        tag += char;
      }
    }
    tags.push(tag);
  }
  return tags;
}

/**
 * Before the page is ready there is no onSubmit yet, so a form without an
 * action sends a plain GET to the page: nothing is saved, nothing is said,
 * and what was typed (a password too) ends up in the address. A string
 * action does the same unless the form says method="post"; a function action
 * becomes a POST, or waits for the page.
 */
const sentOnlyByHand = (source: string) =>
  formTags(source).some(
    (tag) =>
      /\sonSubmit=/.test(tag) && !/\saction=\{\}/.test(tag) && !/\smethod=["']post["']/i.test(tag),
  );

describe("forms", () => {
  const root = path.resolve(import.meta.dirname, "../..");
  const sources = globSync("src/**/*.tsx", { cwd: root }).map((file) => ({
    file,
    source: readFileSync(path.join(root, file), "utf8"),
  }));

  it("reads every form tag however it is written", () => {
    expect(formTags('<form action={save} className="x">')).toEqual([' action={} className="x"']);
    expect(
      formTags(
        [
          "<form",
          "  // Sent by hand: a form action resets the form, don't let it.",
          "  onSubmit={(event) => { event.preventDefault(); }}",
          "  /* > */ aria-label={t('a > b')}",
          ">",
          "<formatted /><FormField />",
        ].join("\n"),
      ),
    ).toEqual(["\n  \n  onSubmit={}\n   aria-label={}\n"]);
  });

  it("spots a form sent only through onSubmit", () => {
    expect(sentOnlyByHand("<form onSubmit={send}>")).toBe(true);
    expect(sentOnlyByHand("<form\n  className='a'\n  onSubmit={(e) => { go(e); }}\n>")).toBe(true);
    // A word in a comment or a formAction in the handler is not an action.
    expect(
      sentOnlyByHand("<form\n  // no action= here\n  onSubmit={() => formAction(data)}\n>"),
    ).toBe(true);
    expect(sentOnlyByHand("<form action={send} onSubmit={sendByHand(send)}>")).toBe(false);
    expect(sentOnlyByHand('<form method="post" action={url} onSubmit={check}>')).toBe(false);
    expect(sentOnlyByHand("<form action={save}>")).toBe(false);
    // A string action without method="post" still sends a GET before the page is ready.
    expect(sentOnlyByHand('<form action="" onSubmit={send}>')).toBe(true);
    expect(sentOnlyByHand('<form action="/x" onSubmit={send}>')).toBe(true);
    expect(sentOnlyByHand('<form action="/x" method="post" onSubmit={send}>')).toBe(false);
  });

  it("always have an action next to an onSubmit, so a press before the page is ready works", () => {
    expect(sources.some(({ source }) => /<form\b[^>]*\sonSubmit=/.test(source))).toBe(true);
    const byHandOnly = sources
      .filter(({ source }) => sentOnlyByHand(source))
      .map(({ file }) => file);
    expect(byHandOnly).toEqual([]);
  });
});
