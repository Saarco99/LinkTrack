import { describe, expect, it, vi } from "vitest";
import { createRunLimit } from "./run-limit";

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

describe("createRunLimit", () => {
  it("never runs more than its limit at once, and runs the rest in order", async () => {
    const limit = createRunLimit(2);
    let running = 0;
    let most = 0;
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3, 4, 5].map((id) =>
        limit.run(async () => {
          running += 1;
          most = Math.max(most, running);
          order.push(id);
          await new Promise((resolve) => setTimeout(resolve, 5));
          running -= 1;
        }),
      ),
    );
    expect(most).toBe(2);
    expect(order).toEqual([1, 2, 3, 4, 5]);
  });

  it("gives the place back when a run fails", async () => {
    const limit = createRunLimit(1);
    await expect(limit.run(() => Promise.reject(new Error("broken")))).rejects.toThrow("broken");
    expect(await limit.run(() => Promise.resolve("next"))).toBe("next");
  });

  it("gives up waiting after the given time without losing a place", async () => {
    vi.useFakeTimers();
    try {
      const limit = createRunLimit(1, { maxWaitMs: 1000 });
      const first = gate();
      const running = limit.run(() => first.opened);
      const waiting = limit.run(() => Promise.resolve("too late"));
      const refused = expect(waiting).rejects.toThrow("waited too long");
      await vi.advanceTimersByTimeAsync(1000);
      await refused;
      first.open();
      await running;
      expect(await limit.run(() => Promise.resolve("free again"))).toBe("free again");
    } finally {
      vi.useRealTimers();
    }
  });
});
