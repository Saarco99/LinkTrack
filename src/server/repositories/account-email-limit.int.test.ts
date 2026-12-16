import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { accountEmailLimit } from "@/server/db/schema";
import {
  ACCOUNT_EMAILS_PER_ADDRESS,
  accountEmailRecipientHash,
  takeAccountEmailAllowance,
} from "./account-email-limit";

describe("account email limit per address", () => {
  it("allows five emails an hour to one address, in any letter case", async () => {
    const address = `nova-${randomUUID()}@example.com`;
    const answers = [];
    for (let attempt = 0; attempt < ACCOUNT_EMAILS_PER_ADDRESS.max + 1; attempt += 1) {
      answers.push(
        await takeAccountEmailAllowance(attempt === 2 ? address.toUpperCase() : address),
      );
    }
    expect(answers).toEqual([true, true, true, true, true, false]);
    // Another address has its own allowance.
    expect(await takeAccountEmailAllowance(`other-${randomUUID()}@example.com`)).toBe(true);
  });

  it("stores a keyed hash, never the address, and starts again after the hour", async () => {
    const address = `quiet-${randomUUID()}@example.com`;
    for (let attempt = 0; attempt < ACCOUNT_EMAILS_PER_ADDRESS.max; attempt += 1) {
      await takeAccountEmailAllowance(address);
    }
    const hash = accountEmailRecipientHash(address);
    expect(hash).not.toContain("quiet");
    const rows = await db()
      .select()
      .from(accountEmailLimit)
      .where(eq(accountEmailLimit.recipientHash, hash));
    expect(rows).toEqual([expect.objectContaining({ count: 5 })]);

    await db()
      .update(accountEmailLimit)
      .set({ windowStart: new Date(Date.now() - 61 * 60 * 1000) })
      .where(eq(accountEmailLimit.recipientHash, hash));
    expect(await takeAccountEmailAllowance(address)).toBe(true);
  });
});
