import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTranslator } from "use-intl/core";
import { expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import { starterTemplates } from "@/i18n/start-texts";
import { db, getPool } from "./client";
import { messageTemplate, workspace } from "./schema";

const MIGRATIONS = path.resolve("src/server/db/migrations");
const file = readdirSync(MIGRATIONS).find((name) => name.endsWith("_starter_templates.sql"));
if (!file) throw new Error("migration not found");
// Only rows are added, so it can run again on a workspace from before.
const migration = readFileSync(path.join(MIGRATIONS, file), "utf8");

const starters = starterTemplates(
  createTranslator({ locale: "en", messages, namespace: "campaigns.message.starts" }),
);

async function workspaceFromBefore(): Promise<string> {
  const [row] = await db().insert(workspace).values({ name: "Robin Example" }).returning();
  return row!.id;
}

const templatesOf = (workspaceId: string) =>
  db()
    .select({
      name: messageTemplate.name,
      subject: messageTemplate.subject,
      body: messageTemplate.body,
    })
    .from(messageTemplate)
    .where(eq(messageTemplate.workspaceId, workspaceId))
    .orderBy(messageTemplate.name);
const byName = (one: { name: string }, other: { name: string }) => (one.name < other.name ? -1 : 1);

it("gives a workspace from before the same texts that a new one begins with", async () => {
  const workspaceId = await workspaceFromBefore();
  await getPool().query(migration);
  expect((await templatesOf(workspaceId)).sort(byName)).toEqual([...starters].sort(byName));
});

it("leaves a template with the same name as the artist wrote it", async () => {
  const workspaceId = await workspaceFromBefore();
  const own = { name: "a LABEL", subject: "For your label", body: "{{listen_link}}" };
  await db()
    .insert(messageTemplate)
    .values({ workspaceId, ...own });
  await getPool().query(migration);
  const found = await templatesOf(workspaceId);
  expect(found).toHaveLength(starters.length);
  expect(found).toContainEqual(own);
});
