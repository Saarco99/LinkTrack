import { describe, expect, it, vi } from "vitest";
import { runDispatch, runSweep, type DispatchDeps } from "./email";

const job = {
  workspaceId: "6a1b8a0e-6d0a-4b5e-9a8e-0c1f2d3e4f50",
  accountId: "7b2c9b1f-7e1b-4c6f-8b9f-1d2e3f4a5b60",
};
const now = new Date("2026-12-16T09:00:00Z");

function deps(results: Awaited<ReturnType<DispatchDeps["sendNext"]>>[]) {
  const queue = [...results];
  const scheduleAt = vi.fn<DispatchDeps["scheduleAt"]>(async () => {});
  const sendNext = vi.fn<DispatchDeps["sendNext"]>(async () => queue.shift() ?? { kind: "idle" });
  return { scheduleAt, sendNext, now: () => now };
}

describe("runDispatch", () => {
  it("sends until the account must wait, then queues the next run for then", async () => {
    const later = new Date(now.getTime() + 45_000);
    const d = deps([{ kind: "continue" }, { kind: "sent", at: now }, { kind: "wait", at: later }]);
    await runDispatch(job, d);
    expect(d.sendNext).toHaveBeenCalledTimes(3);
    expect(d.scheduleAt).toHaveBeenCalledExactlyOnceWith(job, later);
  });

  it("looks again within a minute when the wait is long, so a new setting counts at once", async () => {
    // The daily limit is reached: the next email may go tomorrow.
    const d = deps([{ kind: "wait", at: new Date(now.getTime() + 24 * 60 * 60 * 1000) }]);
    await runDispatch(job, d);
    expect(d.scheduleAt).toHaveBeenCalledExactlyOnceWith(job, new Date(now.getTime() + 60_000));
  });

  it("stops without a next run when nothing is waiting or the account is paused", async () => {
    for (const kind of ["idle", "paused"] as const) {
      const d = deps([{ kind }]);
      await runDispatch(job, d);
      expect(d.scheduleAt).not.toHaveBeenCalled();
    }
  });

  it("tries again shortly when another worker holds the account", async () => {
    const d = deps([{ kind: "busy" }]);
    await runDispatch(job, d);
    expect(d.scheduleAt).toHaveBeenCalledExactlyOnceWith(job, new Date(now.getTime() + 15_000));
  });

  it("hands over to a fresh job after a long run", async () => {
    const d = deps(Array.from({ length: 30 }, () => ({ kind: "continue" as const })));
    await runDispatch(job, d);
    expect(d.sendNext).toHaveBeenCalledTimes(20);
    expect(d.scheduleAt).toHaveBeenCalledExactlyOnceWith(job, now);
  });

  it("refuses job data that is not two ids", async () => {
    await expect(runDispatch({ workspaceId: "x" }, deps([]))).rejects.toThrow();
  });
});

describe("runSweep", () => {
  it("queues a run for every account with work", async () => {
    const scheduleAt = vi.fn(async () => {});
    const count = await runSweep({
      listAccountsWithWork: async () => [job],
      scheduleAt,
      now: () => now,
    });
    expect(count).toBe(1);
    expect(scheduleAt).toHaveBeenCalledExactlyOnceWith(job, now);
  });
});
