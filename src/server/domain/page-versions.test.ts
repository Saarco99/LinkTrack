import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import {
  MAX_PAGE_VERSIONS,
  PAGE_VERSION_NAME_MAX,
  PAGE_VERSION_ROLES,
  pageVersionInputSchema,
  samePageVersion,
  VERSION_STARTS,
  VERSION_WORD_KEYS,
  versionErrorsOf,
  versionForRole,
  versionProblem,
  versionWordLimits,
  versionWordsSchema,
  wordsOfVersion,
  type PageVersionRole,
} from "./page-versions";

const version = (id: string, ...roles: PageVersionRole[]) => ({ id, roles });
const djs = version("djs", "dj");
const labels = version("labels", "label", "press");

describe("versionForRole", () => {
  it("picks the version with the role", () => {
    expect(versionForRole([djs, labels], "dj")).toBe(djs);
    expect(versionForRole([djs, labels], "press")).toBe(labels);
  });

  it("gives the normal page without a match, for Other, and without a contact", () => {
    expect(versionForRole([djs, labels], "producer")).toBeNull();
    expect(versionForRole([djs, labels], "other")).toBeNull();
    expect(versionForRole([djs, labels], null)).toBeNull();
    expect(versionForRole([], "dj")).toBeNull();
    expect(versionForRole([version("empty")], "dj")).toBeNull();
  });
});

describe("versionProblem", () => {
  it("keeps a role on one version, also between two old versions", () => {
    expect(versionProblem([djs, labels], null, ["dj"])).toBe("role_taken");
    expect(versionProblem([djs, labels], "labels", ["label", "dj"])).toBe("role_taken");
    expect(versionProblem([djs, labels], null, ["producer"])).toBeNull();
  });

  it("lets a version keep its own roles, give them up, or have none", () => {
    expect(versionProblem([djs, labels], "labels", ["label", "press"])).toBeNull();
    expect(versionProblem([djs, labels], "labels", [])).toBeNull();
    expect(versionProblem([version("empty")], null, [])).toBeNull();
  });

  it("refuses one more than the most, but still saves the ones that are there", () => {
    const full = Array.from({ length: MAX_PAGE_VERSIONS }, (_, index) => version(`v${index}`));
    expect(versionProblem(full, null, [])).toBe("too_many");
    expect(versionProblem(full.slice(1), null, [])).toBeNull();
    expect(versionProblem(full, "v0", ["dj"])).toBeNull();
  });

  it("has room for every role and one more", () => {
    expect(MAX_PAGE_VERSIONS).toBe(PAGE_VERSION_ROLES.length + 1);
  });
});

describe("the words of a version", () => {
  it("refuse the play question, its buttons and the rating label", () => {
    for (const key of ["question", "yes", "maybe", "no", "rating", "feedbackHeading"]) {
      expect(versionWordsSchema.safeParse({ [key]: "Would you like to sign it?" }).success).toBe(
        false,
      );
    }
  });

  it("are plain text on one line, each within its length", () => {
    expect(versionWordsSchema.parse({ opening: "  Hello label  ", comment: " " })).toEqual({
      opening: "Hello label",
    });
    for (const key of VERSION_WORD_KEYS) {
      const max = versionWordLimits[key];
      expect(versionWordsSchema.safeParse({ [key]: "a".repeat(max) }).success).toBe(true);
      expect(versionWordsSchema.safeParse({ [key]: "a".repeat(max + 1) }).success).toBe(false);
      for (const text of ["<b>Hi</b>", "Hi\nthere", "a\u0000b"]) {
        expect(versionWordsSchema.safeParse({ [key]: text }).success).toBe(false);
      }
    }
  });

  it("always ask “Will you play it?”, also when the normal page renamed it", () => {
    const normal = {
      question: "Would you like to sign it?",
      yes: "Sign me up",
      maybe: "Later",
      no: "Pass",
      feedbackHeading: "Tell me more",
      rating: "Stars",
    };
    expect(wordsOfVersion(normal, { opening: "For your label", comment: "Notes" })).toEqual({
      opening: "For your label",
      // The stars and the heading above them are always as on the normal page.
      feedbackHeading: "Tell me more",
      rating: "Stars",
      comment: "Notes",
    });
    // Left empty: as on the normal page.
    expect(wordsOfVersion({ comment: "Notes" }, {})).toEqual({ comment: "Notes" });
    expect(wordsOfVersion({}, {})).toEqual({});
  });
});

describe("pageVersionInputSchema", () => {
  const input = { name: "Labels", roles: ["label"], words: {} };

  it("needs a plain name and puts each role in once", () => {
    expect(
      pageVersionInputSchema.parse({ ...input, name: " Labels ", roles: ["press", "dj", "dj"] }),
    ).toEqual({ name: "Labels", roles: ["dj", "press"], words: {} });
    for (const name of [
      "",
      "  ",
      "<i>",
      "\u200b",
      "\u200d\u2060",
      "\u3164",
      "a".repeat(PAGE_VERSION_NAME_MAX + 1),
    ]) {
      expect(pageVersionInputSchema.safeParse({ ...input, name }).success).toBe(false);
    }
  });

  it("refuses Other and roles it does not know", () => {
    for (const role of ["other", "radio", ""]) {
      expect(pageVersionInputSchema.safeParse({ ...input, roles: [role] }).success).toBe(false);
    }
  });
});

describe("samePageVersion", () => {
  const label = { name: "Labels", roles: ["label" as const], words: { comment: "Sign it?" } };

  it("sees another name, role or word, and no difference in an empty box", () => {
    expect(samePageVersion(label, { ...label, words: { comment: "Sign it?", opening: "" } })).toBe(
      true,
    );
    expect(samePageVersion(label, { ...label, name: "A&R" })).toBe(false);
    expect(samePageVersion(label, { ...label, roles: ["label", "press"] })).toBe(false);
    expect(samePageVersion(label, { ...label, words: {} })).toBe(false);
  });
});

describe("versionErrorsOf", () => {
  it("names each box that does not pass", () => {
    expect(versionErrorsOf({ name: "DJs", words: { comment: "Where?" } })).toEqual({});
    expect(
      versionErrorsOf({ name: " ", words: { opening: "a".repeat(161), comment: "<b>" } }),
    ).toEqual({ name: "required", opening: "tooLong", comment: "invalidCharacters" });
  });

  it("does not mind what else the editor keeps with a page", () => {
    const draft = { name: "DJs", words: {}, roles: ["dj"], base: null };
    expect(versionErrorsOf(draft)).toEqual({});
  });
});

describe("the ready-made starts", () => {
  it("pass the rules as they are, with a role each", () => {
    const texts = messages.look.versions.starts;
    for (const { id, role } of VERSION_STARTS) {
      const { name } = texts[id];
      const words = Object.fromEntries(VERSION_WORD_KEYS.map((key) => [key, texts[id][key]]));
      expect(pageVersionInputSchema.safeParse({ name, roles: [role], words }).success, id).toBe(
        true,
      );
      expect(
        Object.values(words).every((text) => text !== ""),
        id,
      ).toBe(true);
    }
    expect(new Set(VERSION_STARTS.map(({ role }) => role)).size).toBe(VERSION_STARTS.length);
  });
});
