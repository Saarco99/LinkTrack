import "server-only";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import { poolBlock, poolTester, user } from "@/server/db/schema";
import { TESTED_FEATURES, type TestedFeature } from "@/server/domain/testing";
import { recordAdminAudit } from "./admin-audit";

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** How far somebody on the list is. */
export type TesterState = "none" | "unconfirmed" | "ready" | "blocked" | "suspended";

export interface Tester {
  /** Null when nobody added it in Admin: it is only in POOL_TESTERS. */
  id: string | null;
  /** In POOL_TESTERS, which only the server's settings can change. */
  onServer: boolean;
  email: string;
  features: TestedFeature[];
  /** Null without an account. */
  userId: string | null;
  state: TesterState;
}

const normal = (email: string) => email.trim().toLowerCase();
const sameAs = (email: string) => eq(poolTester.email, normal(email));
const tries = (feature: TestedFeature) => sql`${feature} = any(${poolTester.features})`;

/** In their order, each once. */
const sorted = (features: readonly TestedFeature[]) =>
  TESTED_FEATURES.filter((feature) => features.includes(feature));

export async function isTester(
  email: string,
  feature: TestedFeature,
  reader: Pick<Transaction, "select">,
): Promise<boolean> {
  const [row] = await reader
    .select({ id: poolTester.id })
    .from(poolTester)
    .where(and(sameAs(email), tries(feature)));
  return row !== undefined;
}

/**
 * For a query that has `user`: the account tries this feature. Only once its
 * address is confirmed, or anybody could sign up with the address of a tester.
 */
export const testerCondition = (feature: TestedFeature): SQL => sql`(${user.emailVerified}
  and exists (
    select 1 from ${poolTester} where ${poolTester.email} = ${user.email} and ${tries(feature)}
  ))`;

/** Everybody on the list, those only in the settings last. */
export async function listTesters(): Promise<Tester[]> {
  const added = await db()
    .select({ id: poolTester.id, email: poolTester.email, features: poolTester.features })
    .from(poolTester)
    .orderBy(desc(poolTester.createdAt), desc(poolTester.id));
  const inSettings = new Set(env().POOL_TESTERS);
  const settingsOnly = [...inSettings].filter((email) => !added.some((row) => row.email === email));
  const people = [...added, ...settingsOnly.map((email) => ({ id: null, email, features: [] }))];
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
  return people.map(({ id, email, features }) => {
    const account = byEmail.get(email);
    const onServer = inSettings.has(email);
    return {
      id,
      email,
      onServer,
      features: sorted(onServer ? ["pool", ...features] : features),
      userId: account?.userId ?? null,
      state: stateOf(account),
    };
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

interface Change {
  email: string;
  adminUserId: string;
}

/** The log gets the id and the features, never the address. */
const record = (
  tx: Transaction,
  action: "pool_tester_added" | "pool_tester_changed" | "pool_tester_removed",
  input: { id: string; adminUserId: string; features?: readonly TestedFeature[] },
) =>
  recordAdminAudit(
    {
      actorUserId: input.adminUserId,
      action,
      targetType: "pool_tester",
      targetId: input.id,
      details: input.features ? { features: input.features.join(", ") } : {},
    },
    tx,
  );

/** Changes what somebody tries, and puts them on the list when they are not. False without a change. */
async function change(
  { email, adminUserId }: Change,
  next: (now: TestedFeature[]) => readonly TestedFeature[],
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const first = sorted(next([]));
    const [added] =
      first.length === 0
        ? []
        : await tx
            .insert(poolTester)
            .values({ email: normal(email), features: first })
            .onConflictDoNothing()
            .returning({ id: poolTester.id, features: poolTester.features });
    if (added) {
      await record(tx, "pool_tester_added", { ...added, adminUserId });
      return true;
    }
    const [row] = await tx.select().from(poolTester).where(sameAs(email)).for("update");
    // Taken off the list between the two: the admin sees the list as it is now.
    if (!row) return false;
    const features = sorted(next(row.features));
    if (features.length === row.features.length && features.every((f) => row.features.includes(f)))
      return false;
    await tx.update(poolTester).set({ features }).where(eq(poolTester.id, row.id));
    await record(tx, "pool_tester_changed", { id: row.id, features, adminUserId });
    return true;
  });
}

/** Adds to what the person tries already. False when they try all of it. */
export async function addTester(
  input: Change & { features: readonly TestedFeature[] },
): Promise<boolean> {
  const fromSettings = env().POOL_TESTERS.includes(normal(input.email));
  const features = input.features.filter((feature) => feature !== "pool" || !fromSettings);
  if (features.length === 0) return false;
  return change(input, (now) => [...now, ...features]);
}

/** Turns one feature on or off for somebody on the list, from the next request on. */
export async function setTesterFeature(
  input: Change & { feature: TestedFeature; isOn: boolean },
): Promise<void> {
  const { feature, isOn } = input;
  if (isOn) await addTester({ ...input, features: [feature] });
  else await change(input, (now) => now.filter((one) => one !== feature));
}

/** Ends every test for that address from the next request on. What they did stays. */
export async function removeTester(input: { id: string; adminUserId: string }): Promise<void> {
  await db().transaction(async (tx) => {
    const removed = await tx
      .delete(poolTester)
      .where(eq(poolTester.id, input.id))
      .returning({ id: poolTester.id });
    if (removed.length > 0) await record(tx, "pool_tester_removed", input);
  });
}

/** With the account goes its address. */
export async function forgetTester(email: string, tx: Pick<Transaction, "delete">): Promise<void> {
  await tx.delete(poolTester).where(sameAs(email));
}
