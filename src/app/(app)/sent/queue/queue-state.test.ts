import { describe, expect, it } from "vitest";
import {
  initialQueueState,
  isGone,
  isTooSoon,
  leftToSend,
  queueReducer,
  sendableAfter,
  shortcutFor,
} from "./queue-state";

const start = () => initialQueueState(["a", "b", "c"]);

describe("queueReducer", () => {
  it("moves focus forward and back, wrapping at the ends", () => {
    let state = start();
    state = queueReducer(state, { type: "next" });
    expect(state.current).toBe(1);
    state = queueReducer(queueReducer(state, { type: "next" }), { type: "next" });
    expect(state.current).toBe(0);
    expect(queueReducer(state, { type: "previous" }).current).toBe(2);
    expect(queueReducer(state, { type: "focus", id: "c" }).current).toBe(2);
    expect(queueReducer(state, { type: "focus", id: "missing" })).toBe(state);
  });

  it("keeps an empty list still", () => {
    const empty = initialQueueState([]);
    expect(queueReducer(empty, { type: "next" })).toBe(empty);
    expect(queueReducer(empty, { type: "previous" })).toBe(empty);
  });

  it("records a copy, with or without the clipboard", () => {
    let state = queueReducer(start(), { type: "started", id: "a", busy: "copy" });
    expect(state.statuses.a?.busy).toBe("copy");
    state = queueReducer(state, { type: "copied", id: "a", text: "Hi", clipboardWorked: false });
    expect(state.statuses.a).toEqual({
      busy: null,
      copiedText: "Hi",
      replaced: false,
      clipboardWorked: false,
      tab: "none",
      error: null,
    });
  });

  it("records whether their profile opened after the copy, until the next copy", () => {
    const copy = { type: "copied", id: "a", text: "Hi", clipboardWorked: true } as const;
    let state = queueReducer(queueReducer(start(), copy), { type: "tab", id: "a", tab: "opened" });
    expect(state.statuses.a?.tab).toBe("opened");
    state = queueReducer(state, { type: "tab", id: "a", tab: "blocked" });
    expect(state.statuses.a?.tab).toBe("blocked");
    expect(queueReducer(state, copy).statuses.a?.tab).toBe("none");
  });

  it("lets only the message on the clipboard be the copied one", () => {
    const copy = (id: string) =>
      ({ type: "copied", id, text: `Hi ${id}`, clipboardWorked: true }) as const;
    let state = queueReducer(start(), copy("a"));
    state = queueReducer(state, { type: "tab", id: "a", tab: "toOpen" });
    expect(state.statuses.a?.tab).toBe("toOpen");
    state = queueReducer(state, copy("b"));
    expect(state.statuses.a).toMatchObject({ copiedText: null, replaced: true, tab: "none" });
    expect(state.statuses.b).toMatchObject({ copiedText: "Hi b", replaced: false });
    expect(state.statuses.c?.replaced).toBe(false);
    // Copied again, it is the one to open and paste.
    state = queueReducer(state, copy("a"));
    expect(state.statuses.a).toMatchObject({ copiedText: "Hi a", replaced: false });
    expect(state.statuses.b?.replaced).toBe(true);
  });

  it("takes the chat link back once another message is copied, also after a new load", () => {
    // Loaded again on the way back: the text is gone, and only the chat is ready.
    let state = queueReducer(start(), { type: "tab", id: "a", tab: "toOpen" });
    state = queueReducer(state, {
      type: "copied",
      id: "b",
      text: "Hi b",
      clipboardWorked: true,
    });
    expect(state.statuses.a).toMatchObject({ tab: "none", replaced: true });
    expect(state.statuses.c).toMatchObject({ tab: "none", replaced: false });
  });

  it("keeps a failure on its message and clears it on the next try", () => {
    let state = queueReducer(start(), { type: "failed", id: "b", error: "not_copied" });
    expect(state.statuses.b?.error).toBe("not_copied");
    expect(isGone({ error: "not_copied" })).toBe(false);
    state = queueReducer(state, { type: "started", id: "b", busy: "send" });
    expect(state.statuses.b?.error).toBeNull();
    state = queueReducer(state, { type: "failed", id: "b", error: "opted_out" });
    expect(state.statuses.b && isGone(state.statuses.b)).toBe(true);
  });

  it("drops a sent message and focuses the one after it", () => {
    let state = queueReducer(start(), { type: "focus", id: "b" });
    state = queueReducer(state, { type: "done", id: "b" });
    expect(state.order).toEqual(["a", "c"]);
    expect(state.order[state.current]).toBe("c");
    expect(state.statuses.b).toBeUndefined();

    state = queueReducer(state, { type: "done", id: "c" });
    expect(state.order[state.current]).toBe("a");
    state = queueReducer(state, { type: "done", id: "a" });
    expect(state).toEqual({ order: [], current: 0, statuses: {} });
  });
});

describe("queueReducer with a new list from the server", () => {
  it("takes back a message that was edited, and keeps what happened to the others", () => {
    let state = initialQueueState(["a", "b", "c"]);
    state = queueReducer(state, { type: "started", id: "a", busy: "edit" });
    state = queueReducer(state, { type: "done", id: "a" });
    state = queueReducer(state, { type: "copied", id: "b", text: "Hi", clipboardWorked: true });
    state = queueReducer(state, { type: "loaded", ids: ["b", "c", "a"] });
    expect(state.order).toEqual(["b", "c", "a"]);
    expect(state.current).toBe(0);
    expect(state.statuses.a?.busy).toBeNull();
    expect(state.statuses.b?.copiedText).toBe("Hi");
  });

  it("gives a stopped message another try once the server lists it again", () => {
    let state = queueReducer(start(), { type: "failed", id: "a", error: "nothing_to_play" });
    state = queueReducer(state, { type: "copied", id: "b", text: "Hi", clipboardWorked: true });
    state = queueReducer(state, { type: "failed", id: "b", error: "audio_gone" });
    expect(leftToSend(state)).toEqual(["b", "c"]);
    state = queueReducer(state, { type: "loaded", ids: ["a", "b", "c"] });
    expect(leftToSend(state)).toEqual(["a", "b", "c"]);
    expect(sendableAfter(state, "c", () => true)).toEqual(["a", "b"]);
    expect(state.statuses.b?.copiedText).toBe("Hi");
  });

  it("stays on the message with focus, and starts at the top when that one left", () => {
    const state = queueReducer(initialQueueState(["a", "b", "c"]), { type: "focus", id: "c" });
    expect(queueReducer(state, { type: "loaded", ids: ["c", "d"] }).current).toBe(0);
    expect(queueReducer(state, { type: "loaded", ids: ["a", "b", "c"] }).current).toBe(2);
    expect(queueReducer(state, { type: "loaded", ids: ["a", "b"] }).current).toBe(0);
    expect(queueReducer(state, { type: "loaded", ids: [] }).order).toEqual([]);
  });
});

describe("sendableAfter", () => {
  const everyone = () => true;

  it("starts with the message after this one, and comes round to the skipped ones", () => {
    expect(sendableAfter(start(), "a", everyone)).toEqual(["b", "c"]);
    expect(sendableAfter(start(), "c", everyone)).toEqual(["a", "b"]);
  });

  it("passes over people who cannot get it now", () => {
    expect(sendableAfter(start(), "a", (id) => id !== "b")).toEqual(["c"]);
    let state = queueReducer(start(), { type: "failed", id: "b", error: "opted_out" });
    expect(sendableAfter(state, "a", everyone)).toEqual(["c"]);
    // An expired link will not work on the next try either.
    state = queueReducer(state, { type: "failed", id: "c", error: "link_expired" });
    expect(sendableAfter(state, "a", everyone)).toEqual([]);
  });

  it("passes over a message with nothing to play, on the list or back in draft", () => {
    let state = queueReducer(start(), { type: "failed", id: "b", error: "nothing_to_play" });
    state = queueReducer(state, { type: "failed", id: "c", error: "audio_gone" });
    expect(sendableAfter(state, "a", everyone)).toEqual([]);
    // The copied one stays, to be marked as sent.
    expect(leftToSend(state)).toEqual(["a", "c"]);
  });

  it("offers a message again after a failure that can pass", () => {
    const state = queueReducer(start(), { type: "failed", id: "b", error: "unexpected" });
    expect(sendableAfter(state, "a", everyone)).toEqual(["b", "c"]);
  });

  it("is nobody on the last message, or when this one is not on the list", () => {
    expect(sendableAfter(initialQueueState(["a"]), "a", everyone)).toEqual([]);
    expect(sendableAfter(start(), "a", () => false)).toEqual([]);
    expect(sendableAfter(start(), "missing", everyone)).toEqual([]);
  });
});

describe("leftToSend", () => {
  it("does not count someone the server took off its list", () => {
    let state = queueReducer(start(), { type: "failed", id: "b", error: "opted_out" });
    expect(leftToSend(state)).toEqual(["a", "c"]);
    // An expired link waits for the artist to remove it.
    state = queueReducer(state, { type: "failed", id: "c", error: "link_expired" });
    expect(leftToSend(state)).toEqual(["a", "c"]);
  });
});

describe("isTooSoon", () => {
  it("keeps the sent buttons quiet for a second after each moment that could trick a finger", () => {
    // The chat was opened long ago, or before the page was loaded again (0),
    // and the question has only just appeared.
    expect(isTooSoon(100_000, 0, 99_900)).toBe(true);
    expect(isTooSoon(100_000, 99_001, 0)).toBe(true);
    expect(isTooSoon(100_000, 0, 99_000)).toBe(false);
  });
});

describe("shortcutFor", () => {
  const press = (key: string, extra: Partial<Parameters<typeof shortcutFor>[0]> = {}) =>
    shortcutFor({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      repeat: false,
      inField: false,
      inDialog: false,
      ...extra,
    });

  it("maps the letter keys, in either case", () => {
    expect(press("c")).toBe("copy");
    expect(press("O")).toBe("open");
    expect(press("s")).toBe("sent");
    expect(press("n")).toBe("sentAndNext");
    expect(press("j")).toBe("next");
    expect(press("k")).toBe("previous");
    expect(press("x")).toBeNull();
  });

  it("does nothing behind an open question, whoever it is about", () => {
    for (const key of ["c", "o", "s", "n", "j", "k"]) {
      expect(press(key, { inDialog: true })).toBeNull();
    }
  });

  it("leaves typing, browser shortcuts and held keys alone", () => {
    expect(press("c", { inField: true })).toBeNull();
    expect(press("c", { metaKey: true })).toBeNull();
    expect(press("c", { ctrlKey: true })).toBeNull();
    expect(press("s", { altKey: true })).toBeNull();
    expect(press("j", { repeat: true })).toBeNull();
  });
});
