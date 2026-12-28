import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OPENING_LIMIT_MS = 5000;
const ANA = "0b6c4f5e-3a8f-4d4b-9a51-1f1c2d3e4f50";
const BEN = "1c7d5a6f-4b9a-4e5c-8b62-2a2d3e4f5a61";

class FakeStorage {
  items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
}

let storage: FakeStorage;
let page: EventTarget & { visibilityState: string };
let view: EventTarget;
let onChange: ReturnType<typeof vi.fn<() => void>>;

/** The page as it is after a load: the module's own memory is empty. */
async function loadPage() {
  vi.resetModules();
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  view = Object.assign(new EventTarget(), { sessionStorage: storage });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", view);
  onChange = vi.fn<() => void>();
  const chat = await import("./chat-return");
  const stop = chat.watchReturn(onChange);
  return { ...chat, stop };
}

function show(state: "hidden" | "visible") {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  storage = new FakeStorage();
});
afterEach(() => vi.unstubAllGlobals());

describe("coming back from a chat", () => {
  it("asks once the artist left for the app and came back", async () => {
    const chat = await loadPage();
    expect(chat.askAbout()).toBeNull();
    chat.chatOpened(ANA);
    // Still here: the app has not taken over yet.
    expect(chat.askAbout()).toBeNull();
    show("hidden");
    expect(chat.askAbout()).toBeNull();
    show("visible");
    expect(chat.askAbout()).toBe(ANA);
    expect(onChange).toHaveBeenCalled();
  });

  it("does not ask because of a focus or a page event when nobody left", async () => {
    const chat = await loadPage();
    chat.chatOpened(ANA);
    view.dispatchEvent(new Event("focus"));
    view.dispatchEvent(new Event("pageshow"));
    expect(chat.askAbout()).toBeNull();
  });

  it("never asks when no chat was opened", async () => {
    const chat = await loadPage();
    show("hidden");
    show("visible");
    expect(chat.askAbout()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("asks beside another app on a tablet, where the page is never hidden", async () => {
    const chat = await loadPage();
    chat.chatOpened(ANA);
    view.dispatchEvent(new Event("blur"));
    view.dispatchEvent(new Event("focus"));
    expect(chat.askAbout()).toBe(ANA);
  });

  it("asks when the browser puts the kept page back", async () => {
    const chat = await loadPage();
    chat.chatOpened(ANA);
    view.dispatchEvent(new Event("pagehide"));
    view.dispatchEvent(new Event("pageshow"));
    expect(chat.askAbout()).toBe(ANA);
  });

  it("asks after the page was loaded again, with only the message id kept", async () => {
    (await loadPage()).chatOpened(ANA);
    expect([...storage.items.values()]).toEqual([ANA]);
    const again = await loadPage();
    expect(again.askAbout()).toBe(ANA);
    again.chatAnswered(ANA);
    expect(storage.items.size).toBe(0);
    expect((await loadPage()).askAbout()).toBeNull();
  });

  it("asks once per opening, and again after the chat was opened again", async () => {
    const chat = await loadPage();
    chat.chatOpened(ANA);
    show("hidden");
    show("visible");
    chat.chatAnswered(ANA);
    expect(chat.askAbout()).toBeNull();
    show("hidden");
    show("visible");
    expect(chat.askAbout()).toBeNull();
    chat.chatOpened(ANA);
    show("hidden");
    show("visible");
    expect(chat.askAbout()).toBe(ANA);
  });

  it("asks about the last chat only, and keeps it when another message is answered", async () => {
    const chat = await loadPage();
    chat.chatOpened(ANA);
    chat.chatOpened(BEN);
    chat.chatAnswered(ANA);
    show("hidden");
    show("visible");
    expect(chat.askAbout()).toBe(BEN);
  });

  it("works as long as the page lives when the browser stores nothing", async () => {
    const refuse = () => {
      throw new Error("refused");
    };
    Object.assign(storage, { getItem: refuse, setItem: refuse, removeItem: refuse });
    const chat = await loadPage();
    expect(chat.askAbout()).toBeNull();
    chat.chatOpened(ANA);
    show("hidden");
    show("visible");
    expect(chat.askAbout()).toBe(ANA);
    chat.chatAnswered(ANA);
    expect(chat.askAbout()).toBeNull();
  });

  it("is opening until the artist left, also when the site is slow", async () => {
    vi.useFakeTimers();
    try {
      const chat = await loadPage();
      expect(chat.isOpening()).toBe(false);
      chat.chatOpened(ANA);
      vi.advanceTimersByTime(OPENING_LIMIT_MS - 1);
      expect(chat.isOpening()).toBe(true);
      onChange.mockClear();
      show("hidden");
      expect(chat.isOpening()).toBe(false);
      expect(onChange).toHaveBeenCalled();
      show("visible");
      expect(chat.isOpening()).toBe(false);
      // A chat that did not open, and the page after a load, are not opening either.
      chat.chatOpened(BEN);
      chat.chatAnswered(BEN);
      expect(chat.isOpening()).toBe(false);
      chat.chatOpened(BEN);
      expect((await loadPage()).isOpening()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting when nobody was seen leaving, and still asks after a later return", async () => {
    vi.useFakeTimers();
    try {
      const chat = await loadPage();
      chat.chatOpened(ANA);
      vi.advanceTimersByTime(OPENING_LIMIT_MS - 1000);
      // Another chat starts a wait of its own.
      chat.chatOpened(BEN);
      vi.advanceTimersByTime(1000);
      expect(chat.isOpening()).toBe(true);
      onChange.mockClear();
      vi.advanceTimersByTime(OPENING_LIMIT_MS - 1000);
      expect(chat.isOpening()).toBe(false);
      expect(onChange).toHaveBeenCalled();
      expect(chat.askAbout()).toBeNull();
      show("hidden");
      show("visible");
      expect(chat.askAbout()).toBe(BEN);
    } finally {
      vi.useRealTimers();
    }
  });

  it("listens no more once the page is left", async () => {
    const chat = await loadPage();
    chat.stop();
    chat.chatOpened(ANA);
    show("hidden");
    show("visible");
    expect(onChange).not.toHaveBeenCalled();
  });
});
