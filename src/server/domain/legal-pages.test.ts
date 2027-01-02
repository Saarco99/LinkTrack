import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import { LEGAL_TEMPLATES } from "@/server/legal/templates";
import { LEGAL_BODY_MAX, LEGAL_PAGE_SLUGS, hasUnfinishedParts } from "./legal-pages";
import { parsePlainTextDoc } from "./plain-text-doc";

describe("hasUnfinishedParts", () => {
  it("finds parts still in double brackets", () => {
    expect(hasUnfinishedParts("Write to [[your support address]].")).toBe(true);
    expect(hasUnfinishedParts("Write to hello@example.com.")).toBe(false);
    expect(hasUnfinishedParts("Single [brackets] are ordinary text.")).toBe(false);
  });
});

describe("legal page templates", () => {
  it.each(LEGAL_PAGE_SLUGS)("%s opens with a review note and cannot go out as it is", (slug) => {
    const template = LEGAL_TEMPLATES[slug];
    const [title, note] = parsePlainTextDoc(template);
    expect(title?.kind).toBe("h1");
    expect(note?.text).toMatch(/review/i);
    expect(note?.text).toMatch(/not legal advice/i);
    expect(hasUnfinishedParts(template)).toBe(true);
    expect(template.length).toBeLessThan(LEGAL_BODY_MAX);
  });

  it("has the rule about AI music in the terms", () => {
    expect(LEGAL_TEMPLATES.terms).toMatch(/wholly or for the most part by AI is not allowed/);
    expect(LEGAL_TEMPLATES.terms).toMatch(/small helper/);
  });

  it("says the same about notifications as the built-in privacy page", () => {
    expect(LEGAL_TEMPLATES.privacy).toContain(messages.privacyPolicy.notifications.body);
  });

  it("names no company, person or address, except who carries notifications", () => {
    const every = LEGAL_PAGE_SLUGS.map((slug) => LEGAL_TEMPLATES[slug]).join("\n");
    // The companies that make browsers, and so the same ones for everybody.
    const browsers = "Apple, Google, Mozilla or Microsoft";
    expect(LEGAL_TEMPLATES.privacy).toContain(browsers);
    const all = every.replace(browsers, "");
    expect(all).not.toMatch(/google|stripe|paddle|paypal|lemon|dropbox|soundcloud|trackstack/i);
    expect(all).not.toMatch(/@|https?:/);
  });
});
