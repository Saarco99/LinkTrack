import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { runHealthCheck } from "@/server/jobs/health";

function deps(pingDatabase: () => Promise<void>) {
  const lines: string[] = [];
  let clock = 1_000;
  return {
    lines,
    deps: {
      pingDatabase,
      now: () => (clock += 7),
      logger: createLogger({ level: "info", write: (line) => lines.push(line) }),
    },
  };
}

describe("runHealthCheck", () => {
  it("pings the database and reports latency", async () => {
    const ping = vi.fn().mockResolvedValue(undefined);
    const { deps: d, lines } = deps(ping);
    await expect(runHealthCheck({ trigger: "startup" }, d)).resolves.toEqual({
      ok: true,
      trigger: "startup",
      databaseLatencyMs: 7,
    });
    expect(ping).toHaveBeenCalledOnce();
    expect(lines).toHaveLength(1);
  });

  it("defaults the trigger for scheduled jobs with no payload", async () => {
    const { deps: d } = deps(async () => {});
    await expect(runHealthCheck(null, d)).resolves.toMatchObject({ trigger: "schedule" });
  });

  it("rejects an invalid payload", async () => {
    const { deps: d } = deps(async () => {});
    await expect(runHealthCheck({ trigger: "manual" }, d)).rejects.toThrow();
  });

  it("fails when the database is unreachable, so pg-boss retries", async () => {
    const { deps: d } = deps(() => Promise.reject(new Error("connection refused")));
    await expect(runHealthCheck({}, d)).rejects.toThrow("connection refused");
  });
});
