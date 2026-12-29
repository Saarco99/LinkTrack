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

const { PoolLine, PoolSection } = await import("./pool-invite");
const { poolIsThereFor } = await import("@/server/services/listeners");

const tester = { email: "mara@example.com", emailVerified: true };
const other = { email: "tom@example.com", emailVerified: true };

beforeEach(() => {
  pool.POOL_MODE = "off";
});

describe("the ways into the track pool", () => {
  it("are not there while the pool is off", async () => {
    expect(await PoolSection()).toBeNull();
    expect(await PoolLine()).toBeNull();
    expect(poolIsThereFor(tester)).toBe(false);
  });

  it("are only in the menu of a tester while it is for testers", async () => {
    pool.POOL_MODE = "testers";
    expect(await PoolSection()).toBeNull();
    expect(await PoolLine()).toBeNull();
    expect(poolIsThereFor(tester)).toBe(true);
    expect(poolIsThereFor(other)).toBe(false);
  });

  it("are there for every visitor once it is open", async () => {
    pool.POOL_MODE = "open";
    expect(await PoolSection()).not.toBeNull();
    expect(await PoolLine()).not.toBeNull();
    expect(poolIsThereFor(other)).toBe(true);
  });
});
