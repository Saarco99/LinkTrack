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
import { eraseContact } from "@/server/repositories/contacts";
import { rotateEncryptionKey } from "./key-rotation";
import {
  checkRecipientContactable,
  findNotContactable,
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

    expect(await recordOptOut(workspaceId, contactId, byRecipient)).toEqual({ ok: true, added: 4 });
    // Mail providers may POST the one-click URL more than once.
    expect(await recordOptOut(workspaceId, contactId, byRecipient)).toEqual({ ok: true, added: 0 });

    const rows = await suppressionRows(workspaceId);
    expect(
      rows
        .map((row) => ({
          channel: row.channel,
          source: row.source,
          value: decrypt("suppression", row.valueEncrypted),
        }))
        .sort((a, b) => a.channel.localeCompare(b.channel)),
    ).toEqual([
      { channel: "email", source: "unsubscribe_link", value: identifiers.email },
      { channel: "instagram", source: "unsubscribe_link", value: identifiers.instagram },
      { channel: "soundcloud", source: "unsubscribe_link", value: identifiers.soundcloud },
      { channel: "trackstack", source: "unsubscribe_link", value: identifiers.trackstack },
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
          channels: expect.arrayContaining(["email", "soundcloud", "trackstack", "instagram"]),
          added: 4,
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

    // Another contact entry for the same person, reachable only on Trackstack
    // and Instagram, is suppressed too.
    const sameInbox = await createContactWith(workspaceId, { trackstack: identifiers.trackstack });
    const sameHandle = await createContactWith(workspaceId, { instagram: identifiers.instagram });
    expect(await findNotContactable(workspaceId, [sameInbox, sameHandle])).toEqual(
      new Map([
        [sameInbox, "opted_out"],
        [sameHandle, "opted_out"],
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
    expect(await suppressionRows(workspaceId)).toHaveLength(4);
  });

  it("keeps an opt-out after the contact is erased, and matches a re-added contact", async () => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);
    await recordOptOut(workspaceId, contactId, byRecipient);

    expect(await eraseContact(workspaceId, contactId, await createUser())).toBe(true);
    expect(await suppressionRows(workspaceId)).toHaveLength(4);

    const reimported = await createContactWith(workspaceId, { email: identifiers.email });
    expect(await findNotContactable(workspaceId, [reimported])).toEqual(
      new Map([[reimported, "opted_out"]]),
    );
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
