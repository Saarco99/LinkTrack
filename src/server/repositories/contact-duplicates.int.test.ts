import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { createContactWith, createDeliveredRecipient } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import { contact } from "@/server/db/schema";
import {
  countContactDuplicates,
  dismissDuplicatePair,
  findContactDuplicates,
} from "./contact-duplicates";

// Fictional data only (CLAUDE.md §9).

async function person(
  workspaceId: string,
  fields: { name: string; email?: string; archived?: boolean },
): Promise<string> {
  const [row] = await db()
    .insert(contact)
    .values({
      workspaceId,
      name: fields.name,
      email: fields.email ?? null,
      emailNormalized: fields.email?.toLowerCase() ?? null,
      archivedAt: fields.archived ? new Date() : null,
    })
    .returning({ id: contact.id });
  if (!row) throw new Error("insert returned no row");
  return row.id;
}

describe("findContactDuplicates", () => {
  it("finds Gmail spellings and repeated names, with what tells them apart", async () => {
    const workspaceId = await createWorkspace();
    const suffix = randomUUID().slice(0, 6);
    const dotted = await person(workspaceId, {
      name: `Kite ${suffix}`,
      email: `kite.runner.${suffix}@gmail.com`,
    });
    const plain = await person(workspaceId, {
      name: `Kite Runner ${suffix}`,
      email: `kiterunner${suffix}+promos@gmail.com`,
    });
    await createDeliveredRecipient(workspaceId, plain);
    const named = await person(workspaceId, { name: `Mara ${suffix}` });
    const namedAgain = await person(workspaceId, { name: `mara ${suffix}` });
    // Archived contacts are left out.
    await person(workspaceId, { name: `Mara ${suffix}`, archived: true });

    const review = await findContactDuplicates(workspaceId);
    const pairs = review.pairs.map(({ a, b, reasons }) => ({ ids: [a, b].sort(), reasons }));
    expect(pairs).toContainEqual({ ids: [dotted, plain].sort(), reasons: ["email"] });
    expect(pairs).toContainEqual({ ids: [named, namedAgain].sort(), reasons: ["name"] });
    expect(pairs).toHaveLength(2);
    expect(review.contacts.get(plain)).toMatchObject({ campaigns: 1, soundcloudAvatarUrl: null });
    expect(review.contacts.get(dotted)).toMatchObject({ campaigns: 0 });
    expect(await countContactDuplicates(workspaceId)).toBe(2);
  });

  it("stops suggesting a pair the artist dismissed, in that workspace only", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace();
    const a = await person(workspaceId, { name: "Theo Example" });
    const b = await person(workspaceId, { name: "theo example" });
    const stranger = await createContactWith(other, {});

    expect(await dismissDuplicatePair(other, a, b)).toBe(false);
    expect(await dismissDuplicatePair(workspaceId, a, stranger)).toBe(false);
    expect(await dismissDuplicatePair(workspaceId, a, a)).toBe(false);
    expect(await countContactDuplicates(workspaceId)).toBe(1);

    expect(await dismissDuplicatePair(workspaceId, b, a)).toBe(true);
    // Repeating it is harmless.
    expect(await dismissDuplicatePair(workspaceId, a, b)).toBe(true);
    expect(await findContactDuplicates(workspaceId)).toEqual({ pairs: [], contacts: new Map() });
  });
});
