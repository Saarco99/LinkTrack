import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import { listenLink } from "@/server/db/schema";
import { setPoolLine } from "@/server/repositories/pool-line";

const pool = vi.hoisted(() => ({ isOpen: true }));
vi.mock("./listeners", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./listeners")>()),
  poolIsOpenToEverybody: () => pool.isOpen,
}));
const { poolLineOfListenToken } = await import("./pool-line");

beforeEach(() => {
  pool.isOpen = true;
});

describe("the line to the track pool on a listening page", () => {
  it("is there until the artist turns it off, also on links that are out already", async () => {
    const one = await createListenFixture();
    const other = await createListenFixture();
    expect(await poolLineOfListenToken(one.token)).toBe(true);
    await setPoolLine(one.workspaceId, false);
    expect(await poolLineOfListenToken(one.token)).toBe(false);
    expect(await poolLineOfListenToken(other.token)).toBe(true);
    await setPoolLine(one.workspaceId, true);
    expect(await poolLineOfListenToken(one.token)).toBe(true);
  });

  it("is not there while the pool is not open to everybody", async () => {
    const { token } = await createListenFixture();
    pool.isOpen = false;
    expect(await poolLineOfListenToken(token)).toBe(false);
  });

  it("is not there for a link that is unknown or switched off", async () => {
    expect(await poolLineOfListenToken(generateListenToken().token)).toBe(false);
    expect(await poolLineOfListenToken("nonsense")).toBe(false);
    const { token, linkId } = await createListenFixture();
    await db().update(listenLink).set({ revokedAt: new Date() }).where(eq(listenLink.id, linkId));
    expect(await poolLineOfListenToken(token)).toBe(false);
  });
});
