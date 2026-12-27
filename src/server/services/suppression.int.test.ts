import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
  optOutAudit,
  suppressionRows,
} from "@tests/integration/opt-out-fixtures";
import { decrypt } from "@/server/crypto/encryption";
import { createKeyring, keyring } from "@/server/crypto/keyring";
import { db } from "@/server/db/client";
import {
  auditLog,
  contact,
  erasedAddress,
  listenLink,
  message,
  suppression,
} from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { eraseContact, updateContact } from "@/server/repositories/contacts";
import { mergeContacts } from "./contact-merge";
import { rotateEncryptionKey } from "./key-rotation";
import {
  checkRecipientContactable,
  contactOptedOutAt,
  findNotContactable,
  findOwnOptOuts,
  markContactOptedOut,
  recordOptOut,
  recordRecipientOptOut,
} from "./suppression";

const byRecipient = { source: "unsubscribe_link", actor: { kind: "recipient" } } as const;

describe("recordOptOut", () => {
  it("suppresses every identifier of the contact once, and audits without contact data", async () => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);

    expect(await recordOptOut(workspaceId, contactId, byRecipient)).toEqual({ ok: true, added: 5 });
    // Mail providers may POST the one-click URL more than once.
    expect(await recordOptOut(workspaceId, contactId, byRecipient)).toEqual({ ok: true, added: 0 });

    const rows = await suppressionRows(workspaceId);
    expect(
      rows
        .map((row) => ({
          channel: row.channel,
          source: row.source,
          value: decrypt("suppression", row.valueEncrypted ?? ""),
        }))
        .sort((a, b) => a.channel.localeCompare(b.channel)),
    ).toEqual([
      { channel: "email", source: "unsubscribe_link", value: identifiers.email },
      { channel: "instagram", source: "unsubscribe_link", value: identifiers.instagram },
      { channel: "soundcloud", source: "unsubscribe_link", value: identifiers.soundcloud },
      { channel: "trackstack", source: "unsubscribe_link", value: identifiers.trackstack },
      { channel: "whatsapp", source: "unsubscribe_link", value: identifiers.whatsapp },
    ]);
    // Stored encrypted only: the identifier never appears in plain text.
    for (const row of rows) {
      expect(row.valueEncrypted).not.toContain("avery");
      expect(row.valueHmac).not.toContain("avery");
    }

    const audit = await optOutAudit(workspaceId);
    expect(audit).toEqual([
      {
        actorKind: "recipient",
        actorUserId: null,
        action: "contact.opted_out",
        entity: "contact",
        entityId: contactId,
        meta: {
          source: "unsubscribe_link",
          channels: expect.arrayContaining([
            "email",
            "soundcloud",
            "trackstack",
            "instagram",
            "whatsapp",
          ]),
          added: 5,
        },
      },
    ]);
    expect(JSON.stringify(audit)).not.toContain("avery");
  });

  it("records the artist's manual action with the artist as actor", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const contactId = await createContactWith(workspaceId, { email: newIdentifiers().email });

    expect(await markContactOptedOut(workspaceId, contactId, userId)).toEqual({
      ok: true,
      added: 1,
    });
    expect((await suppressionRows(workspaceId)).map((row) => row.source)).toEqual(["manual"]);
    expect(await optOutAudit(workspaceId)).toMatchObject([
      { actorKind: "user", actorUserId: userId, meta: { source: "manual", channels: ["email"] } },
    ]);
  });

  it("refuses a contact of another workspace and a contact without identifiers", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const foreignContactId = await createContactWith(otherWorkspaceId, newIdentifiers());
    const bareContactId = await createContactWith(workspaceId, {});

    expect(await recordOptOut(workspaceId, foreignContactId, byRecipient)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await recordOptOut(workspaceId, bareContactId, byRecipient)).toEqual({
      ok: false,
      error: "no_identifiers",
    });
    expect(await suppressionRows(workspaceId)).toEqual([]);
    expect(await suppressionRows(otherWorkspaceId)).toEqual([]);
  });
});

describe("recordRecipientOptOut", () => {
  it("also covers the address the message was delivered to", async () => {
    const workspaceId = await createWorkspace();
    const oldEmail = newIdentifiers().email!;
    // The artist changed the contact's email after the message went out.
    const contactId = await createContactWith(workspaceId, { email: newIdentifiers().email });
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: `Avery Example <${oldEmail.toUpperCase()}>`,
    });

    expect(await recordRecipientOptOut(workspaceId, recipientId, "listening_page")).toEqual({
      ok: true,
      added: 2,
    });
    const laterContactId = await createContactWith(workspaceId, { email: oldEmail });
    expect(await findNotContactable(workspaceId, [laterContactId])).toEqual(
      new Map([[laterContactId, "opted_out"]]),
    );
  });

  it("writes nothing for an erased contact", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId);
    await eraseContact(workspaceId, contactId, await createUser());

    expect(await recordRecipientOptOut(workspaceId, recipientId, "unsubscribe_link")).toEqual({
      ok: false,
      error: "contact_erased",
    });
    expect(await suppressionRows(workspaceId)).toEqual([]);
  });
});

describe("opting out after the contact was erased", () => {
  const keptCodes = (workspaceId: string) =>
    db().select().from(erasedAddress).where(eq(erasedAddress.workspaceId, workspaceId));

  /** Got an email, never objected, and was then erased. */
  async function erasedAfterDelivery() {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const { email } = newIdentifiers();
    const contactId = await createContactWith(workspaceId, { email });
    const delivered = await createDeliveredRecipient(workspaceId, contactId, { toAddress: email });
    expect(await eraseContact(workspaceId, contactId, userId)).toBe(true);
    return { workspaceId, userId, email: email!, ...delivered };
  }

  it("keeps only a code with the link, which blocks nobody", async () => {
    const { workspaceId, email } = await erasedAfterDelivery();

    const [kept, ...more] = await keptCodes(workspaceId);
    expect(more).toEqual([]);
    expect(kept).toMatchObject({ channel: "email", valueHmac: expect.stringMatching(/^stable\./) });
    expect(JSON.stringify(kept)).not.toContain(email.split("@")[0]);
    expect(await suppressionRows(workspaceId)).toEqual([]);
    const again = await createContactWith(workspaceId, { email });
    expect(await findNotContactable(workspaceId, [again])).toEqual(new Map());
  });

  it("blocks the address for whoever has it, before or after the opt-out", async () => {
    const { workspaceId, email, recipientId } = await erasedAfterDelivery();
    const already = await createContactWith(workspaceId, { ...newIdentifiers(), email });

    expect(await recordRecipientOptOut(workspaceId, recipientId, "unsubscribe_link")).toEqual({
      ok: true,
      added: 1,
    });

    expect((await findNotContactable(workspaceId, [already])).get(already)).toBe("opted_out");
    expect(await suppressionRows(workspaceId)).toEqual([
      {
        channel: "email",
        source: "unsubscribe_link",
        valueEncrypted: null,
        valueHmac: expect.stringMatching(/^stable\./),
      },
    ]);
    expect(await keptCodes(workspaceId)).toEqual([]);
    expect(await optOutAudit(workspaceId)).toMatchObject([
      {
        actorKind: "recipient",
        entity: "campaign_recipient",
        entityId: recipientId,
        meta: { source: "unsubscribe_link", channels: ["email"], added: 1 },
      },
    ]);
    // Pressed again, or in another workspace: nothing more happens.
    expect(await recordRecipientOptOut(workspaceId, recipientId, "unsubscribe_link")).toEqual({
      ok: false,
      error: "contact_erased",
    });
    const elsewhere = await createWorkspace();
    const stranger = await createContactWith(elsewhere, { email });
    expect(await findNotContactable(elsewhere, [stranger])).toEqual(new Map());
  });

  it("covers the person's other delivered addresses, but not one they no longer had", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const former = newIdentifiers().email;
    const { email, soundcloud, instagram } = newIdentifiers();
    const contactId = await createContactWith(workspaceId, { email, soundcloud, instagram });
    await createDeliveredRecipient(workspaceId, contactId, { toAddress: former });
    await createDeliveredRecipient(workspaceId, contactId, {
      channel: "soundcloud",
      toAddress: soundcloud,
    });
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: email,
    });
    await eraseContact(workspaceId, contactId, userId);
    await recordRecipientOptOut(workspaceId, recipientId, "listening_page");

    const ids = {
      email: await createContactWith(workspaceId, { email }),
      soundcloud: await createContactWith(workspaceId, { soundcloud }),
      former: await createContactWith(workspaceId, { email: former }),
      // Known, but nothing was ever sent to it, so no code of it was kept.
      instagram: await createContactWith(workspaceId, { instagram }),
    };
    expect(await findNotContactable(workspaceId, Object.values(ids))).toEqual(
      new Map([
        [ids.email, "opted_out"],
        [ids.soundcloud, "opted_out"],
      ]),
    );
  });

  it("keeps nothing for someone who got nothing, or whose opt-out is listed", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    for (const state of ["draft", "queued", "cancelled", "failed"] as const) {
      const { email } = newIdentifiers();
      const contactId = await createContactWith(workspaceId, { email });
      const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
        toAddress: email,
      });
      await db()
        .update(message)
        .set({ state, sentAt: null })
        .where(eq(message.campaignRecipientId, recipientId));
      await eraseContact(workspaceId, contactId, userId);
    }
    const { email } = newIdentifiers();
    const optedOutId = await createContactWith(workspaceId, { email });
    await createDeliveredRecipient(workspaceId, optedOutId, { toAddress: email });
    await recordOptOut(workspaceId, optedOutId, byRecipient);

    await eraseContact(workspaceId, optedOutId, userId);
    expect(await keptCodes(workspaceId)).toEqual([]);
  });

  it("goes when the person, added again, opts out with a newer link", async () => {
    const { workspaceId, email, recipientId } = await erasedAfterDelivery();
    const again = await createContactWith(workspaceId, { email });
    const newer = await createDeliveredRecipient(workspaceId, again, { toAddress: email });

    await recordRecipientOptOut(workspaceId, newer.recipientId, "unsubscribe_link");

    expect(await keptCodes(workspaceId)).toEqual([]);
    expect((await findNotContactable(workspaceId, [again])).get(again)).toBe("opted_out");
    // The old link has nothing left to do; the address is blocked already.
    expect(await recordRecipientOptOut(workspaceId, recipientId, "unsubscribe_link")).toEqual({
      ok: false,
      error: "contact_erased",
    });
    expect(await suppressionRows(workspaceId)).toHaveLength(1);
  });

  it("stays when only someone else opts out", async () => {
    const { workspaceId } = await erasedAfterDelivery();
    const other = await createContactWith(workspaceId, newIdentifiers());
    await recordOptOut(workspaceId, other, byRecipient);
    expect(await keptCodes(workspaceId)).toHaveLength(1);
  });

  it("goes with the link", async () => {
    const { workspaceId, recipientId } = await erasedAfterDelivery();
    await db().delete(listenLink).where(eq(listenLink.campaignRecipientId, recipientId));
    expect(await keptCodes(workspaceId)).toEqual([]);
  });
});

describe("findNotContactable", () => {
  it("names the reason, puts an opt-out first and leaves contactable ids out", async () => {
    const workspaceId = await createWorkspace();
    const optedOut = await createContactWith(workspaceId, newIdentifiers());
    const flagged = await createContactWith(workspaceId, newIdentifiers(), { doNotContact: true });
    const both = await createContactWith(workspaceId, newIdentifiers(), { doNotContact: true });
    const reachable = await createContactWith(workspaceId, newIdentifiers());
    const bare = await createContactWith(workspaceId, {});
    await recordOptOut(workspaceId, optedOut, byRecipient);
    await recordOptOut(workspaceId, both, byRecipient);

    expect(
      await findNotContactable(workspaceId, [optedOut, flagged, both, reachable, bare, optedOut]),
    ).toEqual(
      new Map([
        [optedOut, "opted_out"],
        [flagged, "do_not_contact"],
        [both, "opted_out"],
      ]),
    );
    expect(await findNotContactable(workspaceId, [])).toEqual(new Map());
  });

  it("applies an opt-out by email to the person's other channels", async () => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: identifiers.email,
    });
    await recordRecipientOptOut(workspaceId, recipientId, "unsubscribe_link");

    // Another contact entry for the same person, reachable only on Trackstack,
    // Instagram or WhatsApp, is suppressed too.
    const sameInbox = await createContactWith(workspaceId, { trackstack: identifiers.trackstack });
    const sameHandle = await createContactWith(workspaceId, { instagram: identifiers.instagram });
    const sameNumber = await createContactWith(workspaceId, { whatsapp: identifiers.whatsapp });
    expect(await findNotContactable(workspaceId, [sameInbox, sameHandle, sameNumber])).toEqual(
      new Map([
        [sameInbox, "opted_out"],
        [sameHandle, "opted_out"],
        [sameNumber, "opted_out"],
      ]),
    );
  });

  it("stays within the workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);
    const sameEmailElsewhere = await createContactWith(otherWorkspaceId, identifiers);
    await recordOptOut(workspaceId, contactId, byRecipient);

    expect(await findNotContactable(otherWorkspaceId, [sameEmailElsewhere])).toEqual(new Map());
    // An id from another workspace is not looked at.
    expect(await findNotContactable(otherWorkspaceId, [contactId])).toEqual(new Map());
  });

  it("finds opt-outs recorded under the previous key during and after a key rotation", async () => {
    const oldKey = Buffer.alloc(32, 31).toString("base64");
    const newKey = Buffer.alloc(32, 32).toString("base64");
    const oldRing = createKeyring(oldKey);
    const rotatingRing = createKeyring(newKey, [oldKey]);
    const newRing = createKeyring(newKey);
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    await recordOptOut(workspaceId, contactId, byRecipient, { ring: oldRing });

    expect(await findNotContactable(workspaceId, [contactId], { ring: rotatingRing })).toEqual(
      new Map([[contactId, "opted_out"]]),
    );
    // Without the previous key the old rows cannot be matched: the candidates matter.
    expect(await findNotContactable(workspaceId, [contactId], { ring: newRing })).toEqual(
      new Map(),
    );
    // Recording again while rotating adds no second row under the new key.
    expect(await recordOptOut(workspaceId, contactId, byRecipient, { ring: rotatingRing })).toEqual(
      { ok: true, added: 0 },
    );

    await rotateEncryptionKey({ ring: rotatingRing });
    expect(await findNotContactable(workspaceId, [contactId], { ring: newRing })).toEqual(
      new Map([[contactId, "opted_out"]]),
    );
    expect(await suppressionRows(workspaceId)).toHaveLength(5);
  });

  it("matches a Brazilian number with and without its newer 9", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, { whatsapp: "+553188887777" });
    await recordOptOut(workspaceId, contactId, byRecipient);
    await eraseContact(workspaceId, contactId, await createUser());

    const again = await createContactWith(workspaceId, { whatsapp: "+5531988887777" });
    expect((await findNotContactable(workspaceId, [again])).get(again)).toBe("opted_out");
  });

  it("keeps an opt-out after the contact is erased, and matches a re-added contact", async () => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);
    await recordOptOut(workspaceId, contactId, byRecipient);

    expect(await eraseContact(workspaceId, contactId, await createUser())).toBe(true);
    expect(await suppressionRows(workspaceId)).toHaveLength(5);

    const reimported = await createContactWith(workspaceId, { email: identifiers.email });
    expect(await findNotContactable(workspaceId, [reimported])).toEqual(
      new Map([[reimported, "opted_out"]]),
    );
  });
});

describe("contactOptedOutAt", () => {
  const january = new Date("2026-01-12T10:00:00Z");

  /** As if every opt-out so far in this workspace was made then. */
  async function backdateOptOuts(workspaceId: string, createdAt: Date) {
    await db()
      .update(suppression)
      .set({ createdAt })
      .where(eq(suppression.workspaceId, workspaceId));
    await db()
      .update(auditLog)
      .set({ createdAt })
      .where(and(eq(auditLog.workspaceId, workspaceId), eq(auditLog.action, "contact.opted_out")));
  }

  it("gives the first time they opted out", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    expect(await contactOptedOutAt(workspaceId, contactId)).toBeNull();

    await recordOptOut(workspaceId, contactId, byRecipient);
    await backdateOptOuts(workspaceId, january);
    await recordOptOut(workspaceId, contactId, byRecipient);
    expect(await contactOptedOutAt(workspaceId, contactId)).toEqual(january);
  });

  it("leaves out someone who is only blocked by an address they share", async () => {
    const workspaceId = await createWorkspace();
    const label = newIdentifiers();
    const optedOut = await createContactWith(workspaceId, label);
    const other = await createContactWith(workspaceId, {
      ...newIdentifiers(),
      instagram: label.instagram,
    });
    await recordOptOut(workspaceId, optedOut, byRecipient);
    await backdateOptOuts(workspaceId, january);

    expect((await findNotContactable(workspaceId, [other])).get(other)).toBe("opted_out");
    expect(await contactOptedOutAt(workspaceId, other)).toBeNull();
    expect(await findOwnOptOuts(workspaceId, [optedOut, other])).toEqual(
      new Map([[optedOut, january]]),
    );

    // Their own opt-out has its own date, not that of the shared address.
    await recordOptOut(workspaceId, other, byRecipient);
    expect((await contactOptedOutAt(workspaceId, other))?.getTime()).toBeGreaterThan(
      january.getTime(),
    );
  });

  it("keeps the date when the artist corrects the email later", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, { email: newIdentifiers().email });
    await recordOptOut(workspaceId, contactId, byRecipient);
    await backdateOptOuts(workspaceId, january);

    const parsed = parseContactInput({ name: "Avery Example", email: newIdentifiers().email! });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    expect(
      await updateContact(workspaceId, contactId, parsed.contact, await createUser()),
    ).toMatchObject({ ok: true });
    expect(await contactOptedOutAt(workspaceId, contactId)).toEqual(january);
  });

  it("keeps the date through merges", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const [optedOut, second, third] = [
      await createContactWith(workspaceId, { email: newIdentifiers().email }),
      await createContactWith(workspaceId, { email: newIdentifiers().email }),
      await createContactWith(workspaceId, { email: newIdentifiers().email }),
    ];
    await recordOptOut(workspaceId, optedOut, byRecipient);
    await backdateOptOuts(workspaceId, january);

    expect(await mergeContacts(workspaceId, second, optedOut, userId)).toMatchObject({ ok: true });
    expect(await contactOptedOutAt(workspaceId, second)).toEqual(january);
    expect(await mergeContacts(workspaceId, third, second, userId)).toMatchObject({ ok: true });
    expect(await contactOptedOutAt(workspaceId, third)).toEqual(january);
  });

  it("is not the artist's own mark, and stays within the workspace", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, contactId));
    expect(await contactOptedOutAt(workspaceId, contactId)).toBeNull();

    await recordOptOut(workspaceId, contactId, byRecipient);
    expect(await contactOptedOutAt(await createWorkspace(), contactId)).toBeNull();
  });
});

describe("checkRecipientContactable", () => {
  it("answers for one recipient, on any channel", async () => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const reachable = await createContactWith(workspaceId, newIdentifiers());
    const flagged = await createContactWith(workspaceId, newIdentifiers(), { doNotContact: true });
    const optedOut = await createContactWith(workspaceId, identifiers);
    await recordOptOut(workspaceId, optedOut, byRecipient);

    const reachableRecipient = await createDeliveredRecipient(workspaceId, reachable);
    const flaggedRecipient = await createDeliveredRecipient(workspaceId, flagged);
    const soundcloudRecipient = await createDeliveredRecipient(workspaceId, optedOut, {
      channel: "soundcloud",
      toAddress: identifiers.soundcloud,
    });

    expect(await checkRecipientContactable(workspaceId, reachableRecipient.recipientId)).toEqual({
      contactable: true,
    });
    expect(await checkRecipientContactable(workspaceId, flaggedRecipient.recipientId)).toEqual({
      contactable: false,
      reason: "do_not_contact",
    });
    expect(await checkRecipientContactable(workspaceId, soundcloudRecipient.recipientId)).toEqual({
      contactable: false,
      reason: "opted_out",
    });
  });

  it("checks the delivery address as well as the contact", async () => {
    const workspaceId = await createWorkspace();
    const suppressedEmail = newIdentifiers().email!;
    const formerContact = await createContactWith(workspaceId, { email: suppressedEmail });
    await recordOptOut(workspaceId, formerContact, byRecipient);
    await eraseContact(workspaceId, formerContact, await createUser());

    // A message still addressed to the suppressed email, though the contact has moved on.
    const contactId = await createContactWith(workspaceId, { email: newIdentifiers().email });
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: suppressedEmail,
    });
    expect(await checkRecipientContactable(workspaceId, recipientId)).toEqual({
      contactable: false,
      reason: "opted_out",
      addressBlock: "address_opted_out",
    });
  });

  it("refuses erased contacts and recipients of other workspaces, and runs in a transaction", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const erased = await createContactWith(workspaceId, newIdentifiers());
    const erasedRecipient = await createDeliveredRecipient(workspaceId, erased);
    await eraseContact(workspaceId, erased, await createUser());
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId);

    expect(await checkRecipientContactable(workspaceId, erasedRecipient.recipientId)).toEqual({
      contactable: false,
      reason: "contact_erased",
    });
    expect(await checkRecipientContactable(otherWorkspaceId, recipientId)).toEqual({
      contactable: false,
      reason: "not_found",
    });
    const inTransaction = await db().transaction((tx) =>
      checkRecipientContactable(workspaceId, recipientId, { tx, ring: keyring() }),
    );
    expect(inTransaction).toEqual({ contactable: true });
  });
});

describe("when a contact's identifiers change", () => {
  function edited(fields: {
    email?: string | null;
    soundcloudUrl?: string | null;
    trackstackInboxUrl?: string | null;
  }) {
    const parsed = parseContactInput({
      name: "Avery Example",
      email: fields.email ?? "",
      soundcloudUrl: fields.soundcloudUrl ?? "",
      trackstackInboxUrl: fields.trackstackInboxUrl ?? "",
    });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    return parsed.contact;
  }

  /** The channel and value of every opt-out kept, in a fixed order. */
  async function keptOptOuts(workspaceId: string) {
    return (await suppressionRows(workspaceId))
      .map((row) => `${row.channel} ${decrypt("suppression", row.valueEncrypted ?? "")}`)
      .sort();
  }

  it("keeps an opted-out contact opted out when every identifier is replaced", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const first = newIdentifiers();
    const second = newIdentifiers();
    const contactId = await createContactWith(workspaceId, { soundcloud: first.soundcloud });
    await recordOptOut(workspaceId, contactId, byRecipient);
    // As left by an edit from before LinkTrack saved added identifiers.
    await db()
      .update(contact)
      .set({ email: first.email, emailNormalized: first.email })
      .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, contactId)));

    await updateContact(workspaceId, contactId, edited({ email: second.email }), userId);

    expect(await findNotContactable(workspaceId, [contactId])).toEqual(
      new Map([[contactId, "opted_out"]]),
    );
    expect(await keptOptOuts(workspaceId)).toEqual(
      [`email ${first.email}`, `email ${second.email}`, `soundcloud ${first.soundcloud}`].sort(),
    );
    const audit = await optOutAudit(workspaceId);
    expect(audit).toHaveLength(2);
    expect(audit).toContainEqual({
      actorKind: "user",
      actorUserId: userId,
      action: "contact.opted_out",
      entity: "contact",
      entityId: contactId,
      meta: { source: "manual", channels: ["email"], added: 2 },
    });
  });

  describe("and a label's Trackstack inbox is shared with someone who opted out", () => {
    /** Olive opted out; Mara, with the same inbox and her own email, never did. */
    async function sharedInbox() {
      const workspaceId = await createWorkspace();
      const userId = await createUser();
      const olive = newIdentifiers();
      const { email, soundcloud } = newIdentifiers();
      const trackstack = olive.trackstack;
      const oliveId = await createContactWith(workspaceId, { email: olive.email, trackstack });
      await recordOptOut(workspaceId, oliveId, byRecipient);
      const maraId = await createContactWith(workspaceId, { email, soundcloud, trackstack });
      return { workspaceId, userId, maraId, email, soundcloud, trackstack };
    }

    it("lists nothing more when the other person is edited, and frees them without the inbox", async () => {
      const { workspaceId, userId, maraId, email, soundcloud, trackstack } = await sharedInbox();
      const listed = await keptOptOuts(workspaceId);
      const own = { email, soundcloudUrl: soundcloud };

      await updateContact(
        workspaceId,
        maraId,
        edited({ ...own, trackstackInboxUrl: trackstack }),
        userId,
      );
      expect(await keptOptOuts(workspaceId)).toEqual(listed);
      // Blocked for as long as the listed inbox is one of her addresses.
      expect((await findNotContactable(workspaceId, [maraId])).get(maraId)).toBe("opted_out");

      await updateContact(workspaceId, maraId, edited(own), userId);
      expect(await keptOptOuts(workspaceId)).toEqual(listed);
      expect(await findNotContactable(workspaceId, [maraId])).toEqual(new Map());
    });

    it("lists nothing more when the other person is erased", async () => {
      const { workspaceId, userId, maraId, email, soundcloud } = await sharedInbox();
      const listed = await keptOptOuts(workspaceId);

      await eraseContact(workspaceId, maraId, userId);
      expect(await keptOptOuts(workspaceId)).toEqual(listed);
      const again = await createContactWith(workspaceId, { email, soundcloud });
      expect(await findNotContactable(workspaceId, [again])).toEqual(new Map());
    });

    it("keeps the other person's own opt-out, though it added nothing to the list", async () => {
      const { workspaceId, userId, trackstack } = await sharedInbox();
      const { email } = newIdentifiers();
      const maraId = await createContactWith(workspaceId, { trackstack });
      expect(await recordOptOut(workspaceId, maraId, byRecipient)).toEqual({ ok: true, added: 0 });

      await updateContact(workspaceId, maraId, edited({ email }), userId);
      expect((await findNotContactable(workspaceId, [maraId])).get(maraId)).toBe("opted_out");
    });
  });

  it.each(["trackstack", "instagram", "whatsapp"] as const)(
    "keeps an opt-out made while only the %s address was known",
    async (channel) => {
      const workspaceId = await createWorkspace();
      const userId = await createUser();
      const known = newIdentifiers()[channel];
      const optedOutContact = async (email: string | null) => {
        const id = await createContactWith(workspaceId, { [channel]: known });
        await recordOptOut(workspaceId, id, byRecipient);
        await db()
          .update(contact)
          .set({ email, emailNormalized: email })
          .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, id)));
        return id;
      };

      const { email } = newIdentifiers();
      const editedId = await optedOutContact(email);
      await updateContact(workspaceId, editedId, edited({ email }), userId);
      expect((await findNotContactable(workspaceId, [editedId])).get(editedId)).toBe("opted_out");

      const { email: erasedEmail } = newIdentifiers();
      await eraseContact(workspaceId, await optedOutContact(erasedEmail), userId);
      const again = await createContactWith(workspaceId, { email: erasedEmail });
      expect((await findNotContactable(workspaceId, [again])).get(again)).toBe("opted_out");
    },
  );

  it("restores an opt-out that an earlier edit had already lost", async () => {
    const workspaceId = await createWorkspace();
    const { email, soundcloud } = newIdentifiers();
    const contactId = await createContactWith(workspaceId, { soundcloud });
    await recordOptOut(workspaceId, contactId, byRecipient);
    // What such an edit left behind: no listed identifier, only the audit entry.
    await db()
      .update(contact)
      .set({ email, emailNormalized: email, soundcloudUrl: null, soundcloudUrlNormalized: null })
      .where(eq(contact.id, contactId));
    expect(await findNotContactable(workspaceId, [contactId])).toEqual(new Map());

    await updateContact(workspaceId, contactId, edited({ email }), await createUser());
    expect((await findNotContactable(workspaceId, [contactId])).get(contactId)).toBe("opted_out");
  });

  it("does not turn do not contact, which the artist can clear, into an opt-out", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const { email, soundcloud } = newIdentifiers();
    const contactId = await createContactWith(
      workspaceId,
      { email, soundcloud },
      { doNotContact: true },
    );

    await updateContact(workspaceId, contactId, edited({ email }), userId);
    expect(await findNotContactable(workspaceId, [contactId])).toEqual(new Map());
    await db().update(contact).set({ doNotContact: true }).where(eq(contact.id, contactId));
    await eraseContact(workspaceId, contactId, userId);
    expect(await suppressionRows(workspaceId)).toEqual([]);
  });

  it("does not look at opt-outs of another workspace", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace();
    const userId = await createUser();
    const { email, soundcloud } = newIdentifiers();
    await recordOptOut(
      otherWorkspaceId,
      await createContactWith(otherWorkspaceId, { soundcloud }),
      byRecipient,
    );
    const contactId = await createContactWith(workspaceId, { email, soundcloud });

    await updateContact(
      workspaceId,
      contactId,
      edited({ email, soundcloudUrl: soundcloud }),
      userId,
    );
    await eraseContact(workspaceId, contactId, userId);
    expect(await suppressionRows(workspaceId)).toEqual([]);
    expect(await suppressionRows(otherWorkspaceId)).toHaveLength(1);
  });

  it("keeps the opt-out of an erased sample contact as sample data", async () => {
    const workspaceId = await createWorkspace();
    const { email, soundcloud } = newIdentifiers();
    const contactId = await createContactWith(workspaceId, { soundcloud });
    await db().update(contact).set({ isSample: true }).where(eq(contact.id, contactId));
    await recordOptOut(workspaceId, contactId, byRecipient);
    await db()
      .update(contact)
      .set({ email, emailNormalized: email })
      .where(eq(contact.id, contactId));

    await eraseContact(workspaceId, contactId, await createUser());
    expect(
      await db().$count(
        suppression,
        and(eq(suppression.workspaceId, workspaceId), eq(suppression.isSample, false)),
      ),
    ).toBe(0);
  });

  it.each([
    {
      from: "the contact page",
      optOut: (workspaceId: string, contactId: string) =>
        recordOptOut(workspaceId, contactId, byRecipient),
    },
    {
      from: "a listening page",
      optOut: (workspaceId: string, _contactId: string, recipientId: string) =>
        recordRecipientOptOut(workspaceId, recipientId, "listening_page"),
    },
  ])("covers the new address when an opt-out from $from meets an edit", async ({ optOut }) => {
    const workspaceId = await createWorkspace();
    const { email, soundcloud } = newIdentifiers();
    const contactId = await createContactWith(workspaceId, { soundcloud });
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId);

    let pending: Promise<unknown> | undefined;
    await db().transaction(async (tx) => {
      // An edit that has swapped the profile for an address but not committed.
      await tx
        .update(contact)
        .set({
          email,
          emailNormalized: email,
          soundcloudUrl: null,
          soundcloudUrlNormalized: null,
        })
        .where(eq(contact.id, contactId));
      let settled = false;
      pending = optOut(workspaceId, contactId, recipientId).finally(() => {
        settled = true;
      });
      // Until the opt-out waits for the edit, or has wrongly gone ahead of it.
      await expect
        .poll(async () => {
          const blocked = await db().execute(
            sql`select 1 from pg_stat_activity
                where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`,
          );
          return settled || blocked.rows.length > 0;
        })
        .toBe(true);
    });
    await pending;

    expect(await findNotContactable(workspaceId, [contactId])).toEqual(
      new Map([[contactId, "opted_out"]]),
    );
  });
});
