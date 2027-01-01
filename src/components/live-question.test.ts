import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveQuestion } from "./live-question";

interface Answer {
  value: number;
  at: number;
}

/** The other windows of a browser, which Node would only tell after the test. */
class Windows {
  static open: Windows[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    Windows.open.push(this);
  }
  postMessage(data: unknown) {
    for (const other of Windows.open) {
      if (other !== this && other.name === this.name) other.onmessage?.({ data });
    }
  }
  close() {
    Windows.open = Windows.open.filter((other) => other !== this);
  }
}

describe("a question that a page asks again and again", () => {
  const ask = vi.fn<typeof fetch>();
  const question = () => createLiveQuestion<Answer>("/count");
  let value = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    Windows.open = [];
    value = 0;
    ask.mockReset();
    ask.mockImplementation(async () => Response.json({ value: ++value, at: Date.now() }));
    vi.stubGlobal("fetch", ask);
    vi.stubGlobal("BroadcastChannel", Windows);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

  it("is asked at once and then every 15 seconds, however many parts of the page need it", async () => {
    const one = question();
    const stops = [one.start(), one.start(), one.start()];
    await wait(0);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(one.newest()?.value).toBe(1);
    await wait(14);
    expect(ask).toHaveBeenCalledTimes(1);
    await wait(46.5);
    expect(ask).toHaveBeenCalledTimes(5);
    for (const stop of stops) stop();
    await wait(60);
    expect(ask).toHaveBeenCalledTimes(5);
  });

  it("is asked at once when somebody comes back, and once when they look twice", async () => {
    const one = question();
    one.start()();
    await wait(5);
    const stop = one.start();
    await wait(0);
    expect(ask).toHaveBeenCalledTimes(2);
    stop();
    one.start();
    await wait(0.5);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("is asked by one of two windows side by side, and both have the answer", async () => {
    const [here, there] = [question(), question()];
    here.start();
    await wait(6);
    const stop = there.start();
    await wait(0);
    expect(ask).toHaveBeenCalledTimes(2);
    await wait(60);
    expect(ask.mock.calls.length).toBeLessThanOrEqual(6);
    expect(there.newest()).toEqual(here.newest());
    expect(here.newest()?.value).toBe(value);
    // The one that is left asks by itself.
    stop();
    const before = ask.mock.calls.length;
    await wait(17);
    expect(ask).toHaveBeenCalledTimes(before + 1);
  });

  it("says nothing about a lost connection or a refusal, and goes on later", async () => {
    const one = question();
    ask.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    ask.mockResolvedValueOnce(new Response(null, { status: 429 }));
    one.start();
    await wait(16);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(one.newest()).toBeNull();
    await wait(15);
    expect(one.newest()?.value).toBe(1);
  });

  it("keeps the later of two answers, and tells who watches", () => {
    const one = question();
    const changed = vi.fn();
    const stop = one.watch(changed);
    one.hear({ value: 5, at: 200 });
    one.hear({ value: 4, at: 100 });
    expect(one.newest()?.value).toBe(5);
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    one.hear({ value: 6, at: 300 });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("works in a browser where windows cannot tell each other", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const one = question();
    one.start();
    await wait(0);
    expect(one.newest()?.value).toBe(1);
  });
});
