import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import {
  addToList,
  deleteList,
  listContactLists,
  normalizeListName,
  removeFromList,
  renameList,
} from "./contact-lists";
import { createContact, getContact } from "./contacts";

// Fictional people and example.com addresses only (CLAUDE.md §9).

async function contactIn(workspaceId: string, name: string, tags: string[] = []) {
  const parsed = parseContactInput({
    name,
    email: `${name.split(" ")[0]?.toLowerCase()}@example.com`,
    tags,
  });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const saved = await createContact(workspaceId, parsed.contact);
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

const tagsOf = async (workspaceId: string, id: string) => (await getContact(workspaceId, id))?.tags;

describe("contact lists", () => {
  it("normalizes list names like tags", () => {
    expect(normalizeListName("  Techno DJs ")).toEqual({ ok: true, name: "techno djs" });
    expect(normalizeListName(" ")).toEqual({ ok: false, error: "required" });
    expect(normalizeListName("a, b")).toEqual({ ok: false, error: "invalid" });
    expect(normalizeListName("x".repeat(51))).toEqual({ ok: false, error: "too_long" });
  });

  it("adds, counts, removes, renames and deletes within one workspace", async () => {
    const workspaceId = await createWorkspace();
    const mara = await contactIn(workspaceId, "Mara Example", ["warm"]);
    const ines = await contactIn(workspaceId, "Ines Example", ["labels"]);
    const other = await createWorkspace();
    const foreign = await contactIn(other, "Theo Example");

    expect(await addToList(workspaceId, "techno djs", [mara, ines, foreign])).toEqual({
      added: 2,
      full: 0,
    });
    expect(await addToList(workspaceId, "techno djs", [mara])).toEqual({ added: 0, full: 0 });
    expect(await tagsOf(other, foreign)).toEqual([]);
    expect(await listContactLists(workspaceId)).toEqual([
      { name: "labels", members: 1 },
      { name: "techno djs", members: 2 },
      { name: "warm", members: 1 },
    ]);

    expect(await removeFromList(workspaceId, "techno djs", [ines])).toBe(1);
    expect(await tagsOf(workspaceId, ines)).toEqual(["labels"]);

    // Renaming into an existing list merges without duplicates.
    expect(await renameList(workspaceId, "techno djs", "warm")).toBe(1);
    expect(await tagsOf(workspaceId, mara)).toEqual(["warm"]);

    expect(await deleteList(workspaceId, "warm")).toBe(1);
    expect(await tagsOf(workspaceId, mara)).toEqual([]);
    expect(await listContactLists(workspaceId)).toEqual([{ name: "labels", members: 1 }]);
  });
});
