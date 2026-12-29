import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import {
  MAX_PAGE_VERSIONS,
  normalPage,
  PAGE_VERSION_NAME_MAX,
  PAGE_VERSION_ROLES,
  type PageChoice,
  pageChoiceSchema,
  type PageVersionInput,
  pageVersionInputSchema,
  type PageVersionRole,
  samePageVersion,
  shownPageOf,
  VERSION_STARTS,
  VERSION_WORD_KEYS,
  versionErrorsOf,
  versionForPerson,
  versionForRole,
  versionProblem,
  versionWordLimits,
  versionWordsSchema,
  wordsOfVersion,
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
    ).toEqual({
      name: "Labels",
      roles: ["dj", "press"],
      words: {},
      // A version from before there were questions keeps asking the usual one.
      asksWillPlay: true,
      questions: [],
      // And shows everything, like one from before parts could be left out.
      hides: [],
    });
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

describe("the page one person gets", () => {
  const djs = { id: "7b7f3a0e-7a0e-4b53-9a37-0b8c1a4f5a01", roles: ["dj"] as const };
  const labels = { id: "7b7f3a0e-7a0e-4b53-9a37-0b8c1a4f5a02", roles: ["label"] as const };
  const pick = (role: "dj" | "other" | null, choice: PageChoice) =>
    versionForPerson(
      [djs, labels].map(({ id, roles }) => ({ id, roles: [...roles] })),
      { role, choice },
    )?.id ?? null;

  it("follows the role until another page is picked for them", () => {
    expect(pick("dj", { kind: "role" })).toBe(djs.id);
    expect(pick("other", { kind: "role" })).toBeNull();
    expect(pick(null, { kind: "role" })).toBeNull();
    expect(pick("dj", { kind: "version", id: labels.id })).toBe(labels.id);
    expect(pick("dj", { kind: "normal" })).toBeNull();
    // Deleted in another window a moment ago.
    expect(pick("dj", { kind: "version", id: "gone" })).toBeNull();
  });

  it("shows what the version says, and everything on the normal page", () => {
    const version = { words: { opening: "Hi" }, asksWillPlay: false, questions: [] };
    expect(shownPageOf({ comment: "Notes" }, { ...version, hides: ["links"] })).toEqual({
      words: { comment: "Notes", opening: "Hi" },
      asksWillPlay: false,
      questions: [],
      hides: ["links"],
    });
    expect(shownPageOf({ comment: "Notes" }, null)).toEqual(normalPage({ comment: "Notes" }));
    expect(normalPage({}).hides).toEqual([]);
  });

  it("refuses parts and choices it does not know", () => {
    const input = { name: "Labels", roles: [], words: {} };
    expect(pageVersionInputSchema.parse({ ...input, hides: ["links", "highlight"] }).hides).toEqual(
      ["highlight", "links"],
    );
    // The notice and the opt-out can never be left out.
    for (const part of ["notice", "optOut", ""]) {
      expect(pageVersionInputSchema.safeParse({ ...input, hides: [part] }).success).toBe(false);
    }
    expect(pageChoiceSchema.safeParse({ kind: "version", id: "labels" }).success).toBe(false);
    expect(pageChoiceSchema.safeParse({ kind: "normal", id: djs.id }).success).toBe(false);
  });
});

describe("samePageVersion", () => {
  const label: PageVersionInput = {
    name: "Labels",
    roles: ["label"],
    words: { comment: "Sign it?" },
    asksWillPlay: false,
    questions: [{ kind: "choose_one", text: "When?", choices: ["Soon", "Later"] }],
    hides: ["about", "links"],
  };

  it("sees another name, role or word, and no difference in an empty box", () => {
    expect(samePageVersion(label, { ...label, words: { comment: "Sign it?", opening: "" } })).toBe(
      true,
    );
    expect(samePageVersion(label, { ...label, name: "A&R" })).toBe(false);
    expect(samePageVersion(label, { ...label, roles: ["label", "press"] })).toBe(false);
    expect(samePageVersion(label, { ...label, words: {} })).toBe(false);
    expect(samePageVersion(label, { ...label, asksWillPlay: true })).toBe(false);
    expect(samePageVersion(label, { ...label, questions: [] })).toBe(false);
    expect(samePageVersion(label, { ...label, hides: ["about"] })).toBe(false);
    expect(samePageVersion(label, { ...label, hides: ["links", "about"] })).toBe(true);
    expect(
      samePageVersion(label, {
        ...label,
        questions: [{ kind: "choose_one", text: "When?", choices: ["Soon", "Never"] }],
      }),
    ).toBe(false);
  });
});

describe("versionErrorsOf", () => {
  it("names each box that does not pass", () => {
    expect(versionErrorsOf({ name: "DJs", words: { comment: "Where?" }, questions: [] })).toEqual(
      {},
    );
    expect(
      versionErrorsOf({
        name: " ",
        words: { opening: "a".repeat(161), comment: "<b>" },
        questions: [
          { kind: "short_text", text: "" },
          { kind: "choose_one", text: "When?", choices: ["Soon", "", "soon"] },
        ],
      }),
    ).toEqual({
      name: "required",
      opening: "tooLong",
      comment: "invalidCharacters",
      "questions.0.text": "required",
      "questions.1.choices.1": "required",
      "questions.1.choices.2": "repeated",
    });
  });

  it("does not mind what else the editor keeps with a page", () => {
    const draft = { name: "DJs", words: {}, questions: [], roles: ["dj"], base: null };
    expect(versionErrorsOf(draft)).toEqual({});
  });
});

describe("the ready-made starts", () => {
  const texts = messages.look.versions.starts;
  const questionsOf = (start: (typeof VERSION_STARTS)[number]) =>
    start.questions.map(({ text, kind }) => {
      const [id, , key] = text.split(".") as [typeof start.id, string, string];
      return { kind, text: (texts[id].questions as Record<string, string>)[key] };
    });

  it("pass the rules as they are, with a role each", () => {
    for (const start of VERSION_STARTS) {
      const { name, opening, preferredVersion } = texts[start.id];
      const input = {
        name,
        roles: [start.role],
        words: { opening, preferredVersion },
        asksWillPlay: start.asksWillPlay,
        questions: questionsOf(start),
        hides: [],
      };
      expect(pageVersionInputSchema.parse(input), start.id).toEqual(input);
    }
    expect(new Set(VERSION_STARTS.map(({ role }) => role)).size).toBe(VERSION_STARTS.length);
  });

  it("ask only DJs if they will play it; labels and producers get a main question of their own", () => {
    expect(
      VERSION_STARTS.map((start) => [start.id, start.asksWillPlay, questionsOf(start)[0]]),
    ).toEqual([
      ["djs", true, { kind: "short_text", text: "Where will you play it?" }],
      ["labels", false, { kind: "yes_maybe_no", text: "Would you like to sign it?" }],
      ["producers", false, { kind: "yes_maybe_no", text: "Would you like to remix it?" }],
    ]);
  });
});
