import "server-only";
import { desc, eq, inArray } from "drizzle-orm";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import { poolBlock, poolTester, user } from "@/server/db/schema";
import { recordAdminAudit } from "./admin-audit";

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** How far somebody on the list is. */
export type TesterState = "none" | "unconfirmed" | "ready" | "blocked" | "suspended";

export interface PoolTester {
  /** Null when nobody added it in Admin: it is only in POOL_TESTERS. */
  id: string | null;
  /** In POOL_TESTERS, which only the server's settings can change. */
  onServer: boolean;
  email: string;
  /** Null without an account. */
  userId: string | null;
  state: TesterState;
}

const sameAs = (email: string) => eq(poolTester.email, email.trim().toLowerCase());

export async function isPoolTester(
  email: string,
  reader: Pick<Transaction, "select">,
): Promise<boolean> {
  const [row] = await reader.select({ id: poolTester.id }).from(poolTester).where(sameAs(email));
  return row !== undefined;
}

/** Whether an admin added anybody: their addresses can be taken off in every mode. */
export async function hasPoolTesters(): Promise<boolean> {
  const rows = await db().select({ id: poolTester.id }).from(poolTester).limit(1);
  return rows.length > 0;
}

/** Everybody the pool is open to while it is for testers, those only in the settings last. */
export async function listPoolTesters(): Promise<PoolTester[]> {
  const added = await db()
    .select({ id: poolTester.id, email: poolTester.email })
    .from(poolTester)
    .orderBy(desc(poolTester.createdAt), desc(poolTester.id));
  const inSettings = new Set(env().POOL_TESTERS);
  const settingsOnly = [...inSettings].filter((email) => !added.some((row) => row.email === email));
  const people = [...added, ...settingsOnly.map((email) => ({ id: null, email }))];
  if (people.length === 0) return [];
  const accounts = await db()
    .select({
      userId: user.id,
      email: user.email,
      confirmed: user.emailVerified,
      blocked: poolBlock.userId,
      suspendedAt: user.suspendedAt,
    })
    .from(user)
    .leftJoin(poolBlock, eq(poolBlock.userId, user.id))
    .where(
      inArray(
        user.email,
        people.map(({ email }) => email),
      ),
    );
  const byEmail = new Map(accounts.map((account) => [account.email, account]));
  return people.map(({ id, email }) => {
    const account = byEmail.get(email);
    const userId = account?.userId ?? null;
    return { id, email, onServer: inSettings.has(email), userId, state: stateOf(account) };
  });
}

function stateOf(
  account: { confirmed: boolean; blocked: string | null; suspendedAt: Date | null } | undefined,
): TesterState {
  if (!account) return "none";
  if (account.suspendedAt) return "suspended";
  if (account.blocked) return "blocked";
  return account.confirmed ? "ready" : "unconfirmed";
}

/** False when the address is on the list already. The log gets the id, never the address. */
export async function addPoolTester(input: {
  email: string;
  adminUserId: string;
}): Promise<boolean> {
  const email = input.email.trim().toLowerCase();
  if (env().POOL_TESTERS.includes(email)) return false;
  return db().transaction(async (tx) => {
    const [added] = await tx
      .insert(poolTester)
      .values({ email })
      .onConflictDoNothing()
      .returning({ id: poolTester.id });
    if (!added) return false;
    await recordAdminAudit(
      {
        actorUserId: input.adminUserId,
        action: "pool_tester_added",
        targetType: "pool_tester",
        targetId: added.id,
      },
      tx,
    );
    return true;
  });
}

/** Closes the pool for that address from the next request on. What they did in it stays. */
export async function removePoolTester(input: { id: string; adminUserId: string }): Promise<void> {
  await db().transaction(async (tx) => {
    const removed = await tx
      .delete(poolTester)
      .where(eq(poolTester.id, input.id))
      .returning({ id: poolTester.id });
    if (removed.length === 0) return;
    await recordAdminAudit(
      {
        actorUserId: input.adminUserId,
        action: "pool_tester_removed",
        targetType: "pool_tester",
        targetId: input.id,
      },
      tx,
    );
  });
}

/** With the account goes its address. */
export async function forgetPoolTester(
  email: string,
  tx: Pick<Transaction, "delete">,
): Promise<void> {
  await tx.delete(poolTester).where(sameAs(email));
}
