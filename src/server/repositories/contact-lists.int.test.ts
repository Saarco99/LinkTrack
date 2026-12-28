import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTrack, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { campaign, campaignRecipient, contact } from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import {
  addToList,
  countPeopleByList,
  deleteList,
  getContactList,
  listContactLists,
  removeFromList,
  renameList,
} from "./contact-lists";
import { createContact, getContact, listContacts } from "./contacts";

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
      { name: "labels", members: 1, lastCampaign: null },
      { name: "techno djs", members: 2, lastCampaign: null },
      { name: "warm", members: 1, lastCampaign: null },
    ]);

    expect(await removeFromList(workspaceId, "techno djs", [ines])).toBe(1);
    expect(await tagsOf(workspaceId, ines)).toEqual(["labels"]);

    // Renaming into an existing list merges without duplicates.
    expect(await renameList(workspaceId, "techno djs", "warm")).toBe(1);
    expect(await tagsOf(workspaceId, mara)).toEqual(["warm"]);

    expect(await deleteList(workspaceId, "warm")).toBe(1);
    expect(await tagsOf(workspaceId, mara)).toEqual([]);
    expect(await listContactLists(workspaceId)).toEqual([
      { name: "labels", members: 1, lastCampaign: null },
    ]);
  });

  it("never puts sample people on a list", async () => {
    const workspaceId = await createWorkspace();
    const real = await contactIn(workspaceId, "Mara Example");
    const sample = await contactIn(workspaceId, "Sample Example");
    await db().update(contact).set({ isSample: true }).where(eq(contact.id, sample));

    expect(await addToList(workspaceId, "openers", [real, sample])).toEqual({
      added: 1,
      full: 0,
    });
    expect(await tagsOf(workspaceId, sample)).toEqual([]);
  });

  it("counts the people a campaign could have from each list, without sample people", async () => {
    const workspaceId = await createWorkspace();
    await contactIn(workspaceId, "Mara Example", ["openers", "labels"]);
    const archived = await contactIn(workspaceId, "Ines Example", ["openers"]);
    const sample = await contactIn(workspaceId, "Sample Example", ["openers", "made up"]);
    await contactIn(await createWorkspace(), "Theo Example", ["openers"]);
    await db().update(contact).set({ archivedAt: new Date() }).where(eq(contact.id, archived));
    await db().update(contact).set({ isSample: true }).where(eq(contact.id, sample));
    expect(await countPeopleByList(workspaceId)).toEqual([
      { name: "labels", people: 1 },
      { name: "openers", people: 1 },
    ]);
  });

  it("names the latest real campaign that had someone from the list", async () => {
    const workspaceId = await createWorkspace();
    const mara = await contactIn(workspaceId, "Mara Example", ["openers"]);
    const ines = await contactIn(workspaceId, "Ines Example", ["openers", "labels"]);
    await contactIn(workspaceId, "Theo Example", ["unused"]);
    const trackId = await createTrack(workspaceId);
    const campaignIn = async (name: string, createdAt: string, isSample = false) => {
      const [row] = await db()
        .insert(campaign)
        .values({
          workspaceId,
          trackId,
          name,
          linkExpiryDays: 30,
          isSample,
          createdAt: new Date(createdAt),
        })
        .returning({ id: campaign.id });
      if (!row) throw new Error("no campaign");
      return row.id;
    };
    const older = await campaignIn("Spring promo", "2026-03-01T10:00:00Z");
    const newer = await campaignIn("Summer promo", "2026-06-01T10:00:00Z");
    // Made-up demo campaigns never count as the artist's own.
    const sample = await campaignIn("Demo promo", "2026-09-01T10:00:00Z", true);
    await db()
      .insert(campaignRecipient)
      .values([
        { workspaceId, campaignId: older, contactId: mara, channel: "email" },
        { workspaceId, campaignId: older, contactId: ines, channel: "email" },
        { workspaceId, campaignId: newer, contactId: mara, channel: "email" },
        { workspaceId, campaignId: sample, contactId: ines, channel: "email" },
      ]);

    const lists = await listContactLists(workspaceId);
    expect(lists).toEqual([
      {
        name: "labels",
        members: 1,
        lastCampaign: {
          id: older,
          name: "Spring promo",
          createdAt: new Date("2026-03-01T10:00:00Z"),
        },
      },
      {
        name: "openers",
        members: 2,
        lastCampaign: {
          id: newer,
          name: "Summer promo",
          createdAt: new Date("2026-06-01T10:00:00Z"),
        },
      },
      { name: "unused", members: 1, lastCampaign: null },
    ]);
    expect(await getContactList(workspaceId, "openers")).toEqual(lists[1]);
    expect(await getContactList(workspaceId, "nobody here")).toBeNull();
    expect(await getContactList(await createWorkspace(), "openers")).toBeNull();
  });

  it("sorts a list's people by when they were last contacted", async () => {
    const workspaceId = await createWorkspace();
    const never = await contactIn(workspaceId, "Abe Example", ["openers"]);
    const recent = await contactIn(workspaceId, "Zoe Example", ["openers"]);
    const older = await contactIn(workspaceId, "Mia Example", ["openers"]);
    await contactIn(workspaceId, "Off Example");
    await db()
      .update(contact)
      .set({ lastContactedAt: new Date("2026-06-01T10:00:00Z") })
      .where(eq(contact.id, recent));
    await db()
      .update(contact)
      .set({ lastContactedAt: new Date("2026-03-01T10:00:00Z") })
      .where(eq(contact.id, older));

    const { contacts } = await listContacts(workspaceId, {
      archived: false,
      tag: "openers",
      sort: "lastContacted",
    });
    expect(contacts.map((one) => one.id)).toEqual([recent, older, never]);
  });
});
