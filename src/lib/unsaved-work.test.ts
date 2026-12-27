import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  discardUnsavedWork,
  forgetEverythingUnsaved,
  forgetTyped,
  hasUnsavedWork,
  holdUnsavedWork,
  keepTyped,
  parseTyped,
  readTyped,
} from "./unsaved-work";

const typed = { subject: "Night Drive", body: "Hi, this one is for your set" };

describe("unsaved work", () => {
  it("belongs to the page on screen", () => {
    const leaveFirst = holdUnsavedWork({ unsaved: true });
    expect(hasUnsavedWork()).toBe(true);
    // The next page may arrive before the last one lets go.
    const leaveSecond = holdUnsavedWork({ unsaved: false });
    leaveFirst();
    expect(hasUnsavedWork()).toBe(false);
    leaveSecond();
  });

  it("is dropped once, and asks no second time", () => {
    const discard = vi.fn();
    holdUnsavedWork({ unsaved: true, discard });
    discardUnsavedWork();
    discardUnsavedWork();
    expect(discard).toHaveBeenCalledOnce();
    expect(hasUnsavedWork()).toBe(false);
  });
});

describe("a typed message", () => {
  beforeEach(() => {
    const items: Record<string, string> = {};
    // Like the real one: the items are its own keys, the methods are not.
    const methods = {
      getItem: (key: string) => items[key] ?? null,
      setItem: (key: string, value: string) => void (items[key] = value),
      removeItem: (key: string) => void delete items[key],
    };
    const sessionStorage = new Proxy(items, {
      get: (_target, key) => Reflect.get(methods, key),
    });
    vi.stubGlobal("window", { sessionStorage });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("comes back for its own campaign until it is forgotten", () => {
    keepTyped("a", typed);
    expect(parseTyped(readTyped("a"))).toEqual(typed);
    expect(readTyped("b")).toBeNull();
    forgetTyped("a");
    expect(readTyped("a")).toBeNull();
  });

  it("is gone for every campaign after signing out, and nothing else is", () => {
    keepTyped("a", typed);
    keepTyped("b", typed);
    window.sessionStorage.setItem("something-else", "1");
    forgetEverythingUnsaved();
    expect([readTyped("a"), readTyped("b")]).toEqual([null, null]);
    expect(window.sessionStorage.getItem("something-else")).toBe("1");
  });

  it("is ignored when it cannot be read", () => {
    expect(parseTyped(null)).toBeNull();
    expect(parseTyped("{")).toBeNull();
    expect(parseTyped(JSON.stringify({ subject: 1 }))).toBeNull();
    vi.stubGlobal("window", {});
    expect(readTyped("a")).toBeNull();
  });
});
