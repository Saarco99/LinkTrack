import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createFullTree, createWorkspace } from "@tests/integration/fixtures";
import { createUser } from "@tests/integration/opt-out-fixtures";
import { db } from "@/server/db/client";
import {
  auditLog,
  campaignRecipient,
  contact,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
  message,
  messageTransition,
  reply,
  suppression,
  workspaceMember,
} from "@/server/db/schema";
import { parseContactInput, type ContactInput } from "@/server/domain/contacts/contact-input";
import { importContacts, previewContactImport } from "@/server/services/contact-import";
import {
  createContact,
  eraseContact,
  existingContactKeys,
  getContact,
  insertContacts,
  listContactGenres,
  listContacts,
  listContactTags,
  setContactArchived,
  updateContact,
} from "./contacts";

// Fictional people and example.com addresses only (CLAUDE.md §9).

function input(fields: Record<string, unknown>): ContactInput {
  const result = parseContactInput(fields);
  if (!result.ok) throw new Error(`invalid fixture: ${JSON.stringify(result.errors)}`);
  return result.contact;
}

async function create(workspaceId: string, fields: Record<string, unknown>): Promise<string> {
  const result = await createContact(workspaceId, input(fields));
  if (!result.ok) throw new Error(`create failed: ${result.error}`);
  return result.id;
}

const csv = (text: string) => new TextEncoder().encode(text);

describe("contacts repository", () => {
  it("creates and reads a contact, scoped to its workspace", async () => {
    const workspaceId = await createWorkspace();
    const other = await createWorkspace();
    const id = await create(workspaceId, {
      name: "Mara Example",
      email: "Mara@Example.com",
      tags: "Warm, techno",
      role: "DJ",
    });

    expect(await getContact(workspaceId, id)).toMatchObject({
      name: "Mara Example",
      email: "Mara@Example.com",
      role: "dj",
      tags: ["warm", "techno"],
      archivedAt: null,
    });
    expect(await getContact(other, id)).toBeNull();
  });

  it("reports which de-duplication key a save collides with", async () => {
    const workspaceId = await createWorkspace();
    await create(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    const soundcloudId = await create(workspaceId, {
      name: "Theo Example",
      soundcloudUrl: "soundcloud.com/theo-example",
    });

    expect(
      await createContact(workspaceId, input({ name: "Mara", email: "MARA@example.com" })),
    ).toEqual({ ok: false, error: "duplicate", field: "email" });
    expect(
      await updateContact(
        workspaceId,
        soundcloudId,
        input({ name: "Theo Example", email: "mara@example.com" }),
        await createUser(),
      ),
    ).toEqual({ ok: false, error: "duplicate", field: "email" });
    expect(
      await createContact(
        workspaceId,
        input({ name: "Theo", soundcloudUrl: "https://www.soundcloud.com/Theo-Example/tracks" }),
      ),
    ).toEqual({ ok: false, error: "duplicate", field: "soundcloudUrl" });

    // The same person can be a contact of another workspace.
    const other = await createWorkspace();
    expect(
      await createContact(other, input({ name: "Mara", email: "mara@example.com" })),
    ).toMatchObject({ ok: true });
  });

  it("updates every field, clears blank ones and refuses other workspaces", async () => {
    const workspaceId = await createWorkspace();
    const id = await create(workspaceId, {
      name: "Mara Example",
      email: "mara@example.com",
      notes: "Met at a showcase",
      tags: "warm",
    });

    const other = await createWorkspace();
    expect(
      await updateContact(
        other,
        id,
        input({ name: "X", email: "x@example.com" }),
        await createUser(),
      ),
    ).toEqual({
      ok: false,
      error: "not_found",
    });

    expect(
      await updateContact(
        workspaceId,
        id,
        input({ name: "Mara E.", soundcloudUrl: "@mara-example" }),
        await createUser(),
      ),
    ).toEqual({ ok: true, id, heldEmails: 0 });
    expect(await getContact(workspaceId, id)).toMatchObject({
      name: "Mara E.",
      email: null,
      soundcloudUrl: "https://soundcloud.com/mara-example",
      notes: null,
      tags: [],
    });
  });

  it("lists by name and filters by search, tag, role and archive state", async () => {
    const workspaceId = await createWorkspace();
    const zoe = await create(workspaceId, {
      name: "zoe Example",
      email: "zoe@example.com",
      tags: "techno",
    });
    const ada = await create(workspaceId, {
      name: "Ada 100% Example",
      email: "ada@example.com",
      role: "label",
      tags: "Techno, house",
    });
    const archived = await create(workspaceId, { name: "Old Example", email: "old@example.com" });
    await setContactArchived(workspaceId, archived, true);
    const other = await createWorkspace();
    await create(other, { name: "Elsewhere Example", email: "else@example.com", tags: "techno" });

    const ids = async (filter: Parameters<typeof listContacts>[1]) =>
      (await listContacts(workspaceId, filter)).contacts.map((row) => row.id);

    expect(await ids({ archived: false })).toEqual([ada, zoe]);
    expect(await ids({ archived: true })).toEqual([archived]);
    expect(await ids({ archived: false, query: "ZOE@" })).toEqual([zoe]);
    // "%" is matched literally, not as a wildcard.
    expect(await ids({ archived: false, query: "100%" })).toEqual([ada]);
    expect(await ids({ archived: false, query: "%" })).toEqual([ada]);
    expect(await ids({ archived: false, tag: "Techno" })).toEqual([ada, zoe]);
    expect(await ids({ archived: false, tag: "house" })).toEqual([ada]);
    expect(await ids({ archived: false, role: "label" })).toEqual([ada]);
    expect(await listContactTags(workspaceId)).toEqual(["house", "techno"]);
  });

  it("returns one page at a time, or everyone when no page is asked for", async () => {
    const workspaceId = await createWorkspace();
    await db()
      .insert(contact)
      .values(
        Array.from({ length: 510 }, (_, index) => ({
          workspaceId,
          name: `Dj ${String(index + 1).padStart(3, "0")}`,
        })),
      );
    const first = await listContacts(workspaceId, { archived: false, page: 1 });
    expect(first.contacts).toHaveLength(50);
    expect(first.contacts[0]?.name).toBe("Dj 001");
    expect(first.pages).toMatchObject({ page: 1, pageCount: 11, from: 1, to: 50, total: 510 });

    const last = await listContacts(workspaceId, { archived: false, page: 99 });
    expect(last.contacts.map((row) => row.name)).toEqual(
      Array.from({ length: 10 }, (_, index) => `Dj ${501 + index}`),
    );
    expect(
      (await listContacts(workspaceId, { archived: false, query: "dj 00", page: 1 })).pages.total,
    ).toBe(9);

    // The list maker needs all of them: nobody may be missing without a word.
    expect((await listContacts(workspaceId, { archived: false })).contacts).toHaveLength(510);
  });

  it("archives and restores", async () => {
    const workspaceId = await createWorkspace();
    const id = await create(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    expect(await setContactArchived(await createWorkspace(), id, true)).toBe(false);
    expect(await setContactArchived(workspaceId, id, true)).toBe(true);
    expect((await getContact(workspaceId, id))?.archivedAt).toBeInstanceOf(Date);
    expect(await setContactArchived(workspaceId, id, false)).toBe(true);
    expect((await getContact(workspaceId, id))?.archivedAt).toBeNull();
  });

  it("filters by genre, narrows to given ids and ranks given ids first", async () => {
    const workspaceId = await createWorkspace();
    const ada = await create(workspaceId, {
      name: "Ada Example",
      email: "ada@example.com",
      genres: "Techno, Electro",
    });
    const ben = await create(workspaceId, { name: "Ben Example", email: "ben@example.com" });
    const cleo = await create(workspaceId, {
      name: "Cleo Example",
      email: "cleo@example.com",
      genres: "house",
    });
    const ids = async (filter: Parameters<typeof listContacts>[1]) =>
      (await listContacts(workspaceId, filter)).contacts.map((row) => row.id);

    expect(await ids({ archived: false, genre: "TECHNO" })).toEqual([ada]);
    expect(await listContactGenres(workspaceId)).toEqual(["electro", "house", "techno"]);
    expect(await ids({ archived: false, ids: [cleo, ben] })).toEqual([ben, cleo]);
    expect(await ids({ archived: false, ids: [] })).toEqual([]);
    expect(await ids({ archived: false, rankedIds: [cleo, ben] })).toEqual([cleo, ben, ada]);
  });

  it("keeps the SoundCloud picture with its profile", async () => {
    const workspaceId = await createWorkspace();
    const avatar = "https://i1.sndcdn.com/avatars-abc-large.jpg";
    const created = await createContact(workspaceId, {
      ...input({ name: "Mara Example", soundcloudUrl: "soundcloud.com/mara-example" }),
      soundcloudAvatarUrl: avatar,
    });
    if (!created.ok) throw new Error("create failed");
    const id = created.id;
    expect((await getContact(workspaceId, id))?.soundcloudAvatarUrl).toBe(avatar);

    // An update without a picture keeps the stored one.
    await updateContact(
      workspaceId,
      id,
      input({ name: "Mara E.", soundcloudUrl: "soundcloud.com/mara-example" }),
      await createUser(),
    );
    expect((await getContact(workspaceId, id))?.soundcloudAvatarUrl).toBe(avatar);

    // Removing the profile removes its picture, whatever the caller passed.
    await updateContact(
      workspaceId,
      id,
      {
        ...input({ name: "Mara E.", email: "mara@example.com" }),
        soundcloudAvatarUrl: avatar,
      },
      await createUser(),
    );
    expect((await getContact(workspaceId, id))?.soundcloudAvatarUrl).toBeNull();
  });
});

describe("eraseContact", () => {
  it("removes the contact's personal data and keeps counts, states and opt-outs", async () => {
    const workspaceId = await createWorkspace();
    const tree = await createFullTree(workspaceId);
    const database = db();
    await database
      .update(message)
      .set({ toAddress: "avery@example.com", subject: "New track" })
      .where(eq(message.id, tree.messageId));
    await database
      .update(feedback)
      .set({
        preferredVersion: "Dub Mix",
        comment: "Will play it",
        commentQuestion: "Where would you play it?",
        creditName: "Avery",
        publicCredit: true,
      })
      .where(eq(feedback.listenLinkId, tree.linkId));
    await database.update(listenLink).set({ plays: 3 }).where(eq(listenLink.id, tree.linkId));

    const [owner] = await database
      .select({ userId: workspaceMember.userId })
      .from(workspaceMember)
      .where(eq(workspaceMember.workspaceId, workspaceId));
    if (!owner) throw new Error("fixture has no owner");
    expect(await eraseContact(await createWorkspace(), tree.contactId, owner.userId)).toBe(false);
    expect(await getContact(workspaceId, tree.contactId)).not.toBeNull();
    expect(await eraseContact(workspaceId, tree.contactId, owner.userId)).toBe(true);

    expect(await getContact(workspaceId, tree.contactId)).toBeNull();
    expect(
      await database
        .select({
          contactId: campaignRecipient.contactId,
          name: campaignRecipient.displayNameSnapshot,
        })
        .from(campaignRecipient)
        .where(eq(campaignRecipient.id, tree.recipientId)),
    ).toEqual([{ contactId: null, name: null }]);
    expect(
      await database
        .select({
          toAddress: message.toAddress,
          subject: message.subject,
          body: message.body,
          state: message.state,
        })
        .from(message)
        .where(eq(message.id, tree.messageId)),
    ).toEqual([{ toAddress: null, subject: null, body: null, state: "draft" }]);
    expect(
      await database
        .select({ snippet: reply.snippet })
        .from(reply)
        .where(eq(reply.messageId, tree.messageId)),
    ).toEqual([{ snippet: null }]);
    expect(
      await database
        .select({
          preferredVersion: feedback.preferredVersion,
          comment: feedback.comment,
          commentQuestion: feedback.commentQuestion,
          creditName: feedback.creditName,
          publicCredit: feedback.publicCredit,
          rating: feedback.rating,
        })
        .from(feedback)
        .where(eq(feedback.listenLinkId, tree.linkId)),
    ).toEqual([
      {
        preferredVersion: null,
        comment: null,
        commentQuestion: null,
        creditName: null,
        publicCredit: false,
        rating: 5,
      },
    ]);
    expect(await database.$count(listenSession, eq(listenSession.listenLinkId, tree.linkId))).toBe(
      0,
    );
    expect(
      await database.$count(listenEvent, eq(listenEvent.listenSessionId, tree.sessionId)),
    ).toBe(0);
    expect(
      await database
        .select({ plays: listenLink.plays })
        .from(listenLink)
        .where(eq(listenLink.id, tree.linkId)),
    ).toEqual([{ plays: 3 }]);
    expect(
      await database.$count(messageTransition, eq(messageTransition.messageId, tree.messageId)),
    ).toBe(1);
    expect(await database.$count(suppression, eq(suppression.workspaceId, workspaceId))).toBe(1);

    const [entry] = await database
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.workspaceId, workspaceId), eq(auditLog.action, "contact.erased")));
    expect(entry).toMatchObject({
      actorKind: "user",
      actorUserId: owner.userId,
      entity: "contact",
      entityId: tree.contactId,
      meta: { campaignRecipients: 1 },
    });
  });
});

describe("contact import", () => {
  const file = csv(
    [
      "Name,E-mail,SoundCloud,Tags",
      "Mara Example,mara@example.com,,warm",
      "Theo Example,,soundcloud.com/theo-example,",
      "No Channel,,,",
      "Mara Again,MARA@example.com,,",
      "Existing Example,existing@example.com,,",
    ].join("\n"),
  );

  it("previews every row against the workspace's contacts, archived ones included", async () => {
    const workspaceId = await createWorkspace();
    const existing = await create(workspaceId, {
      name: "Existing Example",
      email: "existing@example.com",
    });
    await setContactArchived(workspaceId, existing, true);

    const result = await previewContactImport(workspaceId, file);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.preview.counts).toEqual({
      new: 2,
      duplicate_in_file: 1,
      matches_existing: 1,
      invalid: 1,
    });
    expect(result.preview.sample.map((row) => row.name)).toEqual(["Mara Example", "Theo Example"]);
    expect(result.preview.attention).toEqual([
      { row: 4, status: "invalid", errors: [{ field: "form", code: "no_channel" }] },
      { row: 5, status: "duplicate_in_file", name: "Mara Again", duplicateOfRow: 2 },
      { row: 6, status: "matches_existing", name: "Existing Example", fields: ["email"] },
    ]);
    expect(result.preview.moreAttention).toBe(0);
  });

  it("adds only the new rows and is safe to run twice", async () => {
    const workspaceId = await createWorkspace();
    await create(workspaceId, { name: "Existing Example", email: "existing@example.com" });

    expect(await importContacts(workspaceId, file)).toEqual({ ok: true, imported: 2, skipped: 3 });
    expect(await importContacts(workspaceId, file)).toEqual({ ok: true, imported: 0, skipped: 5 });
    const { contacts } = await listContacts(workspaceId, { archived: false });
    expect(contacts.map((row) => row.name)).toEqual([
      "Existing Example",
      "Mara Example",
      "Theo Example",
    ]);
  });

  it("skips a row whose key arrived after the preview instead of failing", async () => {
    const workspaceId = await createWorkspace();
    const keys = await existingContactKeys(workspaceId);
    expect(keys.email.size).toBe(0);
    await create(workspaceId, { name: "Fast Example", email: "fast@example.com" });

    expect(
      await insertContacts(workspaceId, [
        input({ name: "Fast Example", email: "fast@example.com" }),
        input({ name: "Slow Example", email: "slow@example.com" }),
      ]),
    ).toBe(1);
    expect(await db().$count(contact, eq(contact.workspaceId, workspaceId))).toBe(2);
  });

  it("refuses unreadable files with a code", async () => {
    const workspaceId = await createWorkspace();
    expect(await importContacts(workspaceId, csv("Notes\nhello"))).toEqual({
      ok: false,
      error: { code: "missing_name_column" },
    });
  });
});
