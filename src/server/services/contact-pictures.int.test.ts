import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import { contact } from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { createContact, getContact, updateContact } from "@/server/repositories/contacts";
import { fillContactPictures } from "./contact-pictures";
import type { SoundCloudProfileLookup } from "./soundcloud";

// Fictional profiles (CLAUDE.md §9).
const PICTURE = "https://i1.sndcdn.com/avatars-000001-abcdef-t500x500.jpg";
const found = (avatarUrl: string | null): SoundCloudProfileLookup => ({
  ok: true,
  profile: { name: "Example", avatarUrl, profileUrl: "https://soundcloud.com/example" },
});
const input = (slug: string) => {
  const parsed = parseContactInput({ name: slug, soundcloudUrl: `soundcloud.com/${slug}` });
  if (!parsed.ok) throw new Error("invalid fixture");
  return parsed.contact;
};

async function importedContact(slug: string) {
  // Only this test's contacts are due: the sweep covers every workspace, and
  // other tests share the database.
  await db().update(contact).set({ soundcloudAvatarCheckedAt: new Date() });
  const workspaceId = await createWorkspace();
  const saved = await createContact(workspaceId, input(slug));
  if (!saved.ok) throw new Error("could not create the contact");
  return { workspaceId, id: saved.id };
}

const run = (lookup: (url: string) => Promise<SoundCloudProfileLookup>) =>
  fillContactPictures({ lookup, pause: async () => {} });

describe("fillContactPictures", () => {
  it("adds the profile picture to a contact saved without one, once", async () => {
    const { workspaceId, id } = await importedContact("wren-example");
    const lookup = vi.fn(async () => found(PICTURE));
    expect(await run(lookup)).toEqual({ checked: 1, filled: 1 });
    expect(lookup).toHaveBeenCalledExactlyOnceWith("https://soundcloud.com/wren-example");
    expect((await getContact(workspaceId, id))?.soundcloudAvatarUrl).toBe(PICTURE);
    expect(await run(lookup)).toEqual({ checked: 0, filled: 0 });
  });

  it("does not ask again about a profile without a picture or one that is gone", async () => {
    for (const answer of [found(null), { ok: false, error: "soundcloud_not_found" } as const]) {
      await importedContact("no-picture-example");
      expect(await run(async () => answer)).toEqual({ checked: 1, filled: 0 });
      expect(await run(async () => found(PICTURE))).toEqual({ checked: 0, filled: 0 });
    }
  });

  it("looks again when the contact is saved again, such as with a new link", async () => {
    const { workspaceId, id } = await importedContact("old-link-example");
    await run(async () => ({ ok: false, error: "soundcloud_not_found" }));
    await updateContact(workspaceId, id, input("new-link-example"), await createUser());
    expect(await run(async () => found(PICTURE))).toEqual({ checked: 1, filled: 1 });
  });

  it("stops early when SoundCloud does not answer, and tries again next time", async () => {
    const { workspaceId } = await importedContact("busy-1-example");
    for (const slug of ["busy-2-example", "busy-3-example", "busy-4-example", "busy-5-example"]) {
      await createContact(workspaceId, input(slug));
    }
    const down = vi.fn(async () => ({ ok: false, error: "soundcloud_unreachable" }) as const);
    expect(await run(down)).toEqual({ checked: 0, filled: 0 });
    expect(down).toHaveBeenCalledTimes(3);
    expect(await run(async () => found(PICTURE))).toEqual({ checked: 5, filled: 5 });
  });

  it("never puts a picture on a contact whose link changed during the lookup", async () => {
    const { workspaceId, id } = await importedContact("before-example");
    await run(async () => {
      await updateContact(workspaceId, id, input("after-example"), await createUser());
      return found(PICTURE);
    });
    expect((await getContact(workspaceId, id))?.soundcloudAvatarUrl).toBeNull();
    const [row] = await db().select().from(contact).where(eq(contact.id, id));
    expect(row?.soundcloudAvatarCheckedAt).toBeNull();
  });

  it("leaves archived contacts alone", async () => {
    const { id } = await importedContact("archived-example");
    await db().update(contact).set({ archivedAt: new Date() }).where(eq(contact.id, id));
    expect(await run(async () => found(PICTURE))).toEqual({ checked: 0, filled: 0 });
  });
});
