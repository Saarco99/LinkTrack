import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askAboutUnsavedWork,
  claimTyped,
  confirmSaved,
  discardUnsavedWork,
  forgetEverythingUnsaved,
  forgetTyped,
  hasUnsavedWork,
  holdUnsavedWork,
  keepsTypedText,
  keepTyped,
  parseTyped,
  readTyped,
  typedStanding,
  watchTyped,
} from "./unsaved-work";

const words = (subject: string) => ({ subject, body: "Hi, this one is for your set" });
const typed = { text: words("Night Drive"), base: null, sent: null };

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

  it("hears that the artist is being asked, while it is on screen", () => {
    const onAsk = vi.fn();
    const leave = holdUnsavedWork({ unsaved: true, onAsk });
    askAboutUnsavedWork();
    leave();
    askAboutUnsavedWork();
    expect(onAsk).toHaveBeenCalledOnce();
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

function stubStorage(): void {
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
}

describe("a typed message", () => {
  beforeEach(stubStorage);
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

  it("stays until what was sent is confirmed", () => {
    keepTyped("a", typed);
    confirmSaved("a");
    expect(parseTyped(readTyped("a"))).toEqual(typed);
    keepTyped("a", { ...typed, sent: typed.text });
    expect(readTyped("a")).not.toBeNull();
    confirmSaved("a");
    expect(readTyped("a")).toBeNull();
  });

  it("keeps the words typed after the save was sent", () => {
    keepTyped("a", { text: words("Longer"), base: null, sent: words("Short") });
    confirmSaved("a");
    expect(parseTyped(readTyped("a"))).toEqual({
      text: words("Longer"),
      base: words("Short"),
      sent: null,
    });
  });

  it("tells who watches when it is dropped, once", () => {
    const onDropped = vi.fn();
    const stop = watchTyped(onDropped);
    keepTyped("a", typed);
    expect(onDropped).not.toHaveBeenCalled();
    forgetTyped("a");
    forgetTyped("a");
    expect(onDropped).toHaveBeenCalledOnce();
    stop();
  });

  it("lasts as long as the page where the browser stores nothing", () => {
    vi.stubGlobal("window", {});
    keepTyped("a", typed);
    expect(parseTyped(readTyped("a"))).toEqual(typed);
    forgetEverythingUnsaved();
    expect(readTyped("a")).toBeNull();
  });

  it("is ignored when it cannot be read", () => {
    expect(parseTyped(null)).toBeNull();
    expect(parseTyped("{")).toBeNull();
    expect(parseTyped(JSON.stringify({ text: { subject: 1 } }))).toBeNull();
    vi.stubGlobal("window", {});
    expect(readTyped("a")).toBeNull();
  });
});

describe("typed text and the saved message of now", () => {
  const [text, old, other] = [words("Typed"), words("Saved before"), words("Another tab")];

  it("is saved when they are the same", () => {
    expect(typedStanding({ text, base: old, sent: null }, text)).toBe("saved");
  });

  it("is unsaved while the message it was typed over stands", () => {
    expect(typedStanding({ text, base: null, sent: null }, null)).toBe("unsaved");
    expect(typedStanding({ text, base: old, sent: text }, old)).toBe("unsaved");
    // Typed on while an earlier save was on its way.
    expect(typedStanding({ text, base: old, sent: other }, other)).toBe("unsaved");
  });

  it("is moved once another message was saved", () => {
    expect(typedStanding({ text, base: old, sent: null }, other)).toBe("moved");
    expect(typedStanding({ text, base: null, sent: null }, other)).toBe("moved");
    expect(typedStanding({ text, base: old, sent: text }, other)).toBe("moved");
  });
});

describe("who a tab keeps text for", () => {
  beforeEach(stubStorage);
  afterEach(() => vi.unstubAllGlobals());

  it("knows of typed text on any page of this tab", () => {
    expect(keepsTypedText()).toBe(false);
    keepTyped("a", typed);
    expect(keepsTypedText()).toBe(true);
    forgetTyped("a");
    expect(keepsTypedText()).toBe(false);
  });

  it("knows of it too where the browser stores nothing", () => {
    vi.stubGlobal("window", {});
    keepTyped("a", typed);
    expect(keepsTypedText()).toBe(true);
    forgetEverythingUnsaved();
    expect(keepsTypedText()).toBe(false);
  });

  it("keeps the text when the same person signs in again, and drops it for someone else", () => {
    claimTyped("nova");
    keepTyped("a", typed);
    claimTyped("nova");
    expect(readTyped("a")).not.toBeNull();
    claimTyped("robin");
    expect(readTyped("a")).toBeNull();
  });
});
