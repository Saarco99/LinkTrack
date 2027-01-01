import { beforeEach, describe, expect, it, vi } from "vitest";

const pool = vi.hoisted(() => ({ POOL_MODE: "off", POOL_TESTERS: ["mara@example.com"] }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  env: () => pool,
}));
vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("next-intl/server", () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
}));

// Nobody was added in Admin: only the settings count here.
vi.mock("@/server/repositories/pool-testers", () => ({
  isPoolTester: () => Promise.resolve(false),
}));

const signUps = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/server/services/workspaces", () => ({
  currentSignUpDecision: () => Promise.resolve(signUps),
}));

const { DoorsOr, PoolLine } = await import("./pool-invite");
const { poolIsThereFor } = await import("@/server/services/listeners");

const tester = { email: "mara@example.com", emailVerified: true };
const other = { email: "tom@example.com", emailVerified: true };

beforeEach(() => {
  pool.POOL_MODE = "off";
  signUps.allowed = true;
});

/** The home page and the sign-in page show what they showed before. */
const nothingNew = async () =>
  (await DoorsOr({ children: "button" })) === "button" && (await PoolLine()) === null;

describe("the ways into the track pool", () => {
  it("are not there while the pool is off", async () => {
    expect(await nothingNew()).toBe(true);
    expect(await poolIsThereFor(tester)).toBe(false);
  });

  it("are only in the menu of a tester while it is for testers", async () => {
    pool.POOL_MODE = "testers";
    expect(await nothingNew()).toBe(true);
    expect(await poolIsThereFor(tester)).toBe(true);
    expect(await poolIsThereFor(other)).toBe(false);
  });

  it("are there for every visitor once it is open", async () => {
    pool.POOL_MODE = "open";
    expect(await DoorsOr({ children: "button" })).not.toBe("button");
    expect(await PoolLine()).not.toBeNull();
    expect(await poolIsThereFor(other)).toBe(true);
  });

  it("offer no choice where nobody can sign up", async () => {
    pool.POOL_MODE = "open";
    signUps.allowed = false;
    expect(await DoorsOr({ children: "button" })).toBe("button");
  });
});
