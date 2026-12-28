import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { db, getPool } from "./client";
import { campaignRecipient, feedback } from "./schema";

const MIGRATIONS = path.resolve("src/server/db/migrations");
const file = readdirSync(MIGRATIONS).find((name) => name.endsWith("_comment_question.sql"));
if (!file) throw new Error("migration not found");
// The column is there already; only the second part can run again.
const [, cleanUp] = readFileSync(path.join(MIGRATIONS, file), "utf8").split(
  "--> statement-breakpoint",
);
if (!cleanUp) throw new Error("the migration has no second part");

/** Feedback of a person, whose campaign entry then looks like this. */
async function preferredBy(
  entry: Partial<typeof campaignRecipient.$inferInsert> | null,
  comment: string | null = null,
) {
  const { workspaceId, linkId, recipientId } = await createListenFixture({});
  await db()
    .insert(feedback)
    .values({ workspaceId, listenLinkId: linkId, preferredVersion: "Dub", comment });
  if (entry) {
    await db().update(campaignRecipient).set(entry).where(eq(campaignRecipient.id, recipientId));
  }
  return linkId;
}

it("clears the preferred version of deleted people, and only theirs", async () => {
  const deleted = await preferredBy({ contactId: null, displayNameSnapshot: null });
  const kept = [
    await preferredBy(null),
    await preferredBy({ contactId: null, displayNameSnapshot: "Avery" }),
    await preferredBy({ contactId: null, displayNameSnapshot: null }, "Lovely."),
  ];
  await getPool().query(cleanUp);
  const preferred = async (linkId: string) =>
    (await db().select().from(feedback).where(eq(feedback.listenLinkId, linkId)))[0]
      ?.preferredVersion;
  expect(await preferred(deleted)).toBeNull();
  for (const linkId of kept) expect(await preferred(linkId)).toBe("Dub");
});
