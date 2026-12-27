import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
  optOutAudit,
  setArtistName,
  suppressionRows,
} from "@tests/integration/opt-out-fixtures";
import { generateListenToken } from "@/server/crypto/tokens";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { eraseContact, updateContact } from "@/server/repositories/contacts";
import { hasOptedOut, optOutByListenToken, optOutSenderName } from "./opt-out";
import {
  checkRecipientContactable,
  contactOptedOutAt,
  findNotContactable,
  recordOptOut,
} from "./suppression";

const HOUR = 3_600_000;

describe("optOutByListenToken", () => {
  it("records the recipient's opt-out from the listening page", async () => {
    const workspaceId = await createWorkspace();
    const identifiers = newIdentifiers();
    const contactId = await createContactWith(workspaceId, identifiers);
    const { token } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: identifiers.email,
    });

    await optOutByListenToken(token, "listening_page");
    const rows = await suppressionRows(workspaceId);
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((row) => row.source))).toEqual(new Set(["listening_page"]));
    expect(await optOutAudit(workspaceId)).toMatchObject([
      { actorKind: "recipient", entityId: contactId, meta: { source: "listening_page" } },
    ]);
  });

  it("ignores unknown and malformed tokens without failing", async () => {
    await expect(
      optOutByListenToken(generateListenToken().token, "listening_page"),
    ).resolves.toBeUndefined();
    await expect(optOutByListenToken("not-a-token", "listening_page")).resolves.toBeUndefined();
  });
});

describe("hasOptedOut", () => {
  const byRecipient = { source: "unsubscribe_link", actor: { kind: "recipient" } } as const;

  function withEmail(email: string) {
    const parsed = parseContactInput({ name: "Avery Example", email });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    return parsed.contact;
  }

  it("confirms the person's own opt-out", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { token } = await createDeliveredRecipient(workspaceId, contactId);
    expect(await hasOptedOut(token)).toBe(false);

    await optOutByListenToken(token, "listening_page");
    expect(await hasOptedOut(token)).toBe(true);
  });

  it.each(["instagram", "whatsapp", "trackstack"] as const)(
    "never tells that someone with the same %s address opted out",
    async (channel) => {
      const workspaceId = await createWorkspace();
      const label = newIdentifiers();
      const first = await createContactWith(workspaceId, {
        ...newIdentifiers(),
        [channel]: label[channel],
      });
      const second = await createContactWith(workspaceId, {
        ...newIdentifiers(),
        [channel]: label[channel],
      });
      const { recipientId, token } = await createDeliveredRecipient(workspaceId, second, {
        channel,
        toAddress: label[channel],
      });

      await recordOptOut(workspaceId, first, byRecipient);
      // Nothing goes to them either, but their page stays as it was.
      expect(await checkRecipientContactable(workspaceId, recipientId)).toMatchObject({
        contactable: false,
        reason: "opted_out",
      });
      expect(await hasOptedOut(token)).toBe(false);

      // Their own choice still works, and is confirmed.
      await optOutByListenToken(token, "listening_page");
      expect(await hasOptedOut(token)).toBe(true);
    },
  );

  it("never tells that the new owner of an address on their message opted out", async () => {
    const workspaceId = await createWorkspace();
    const former = newIdentifiers().email;
    const contactId = await createContactWith(workspaceId, { email: newIdentifiers().email });
    const { recipientId, token } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: former,
    });
    const owner = await createContactWith(workspaceId, { email: former });
    await recordOptOut(workspaceId, owner, byRecipient);

    expect(await checkRecipientContactable(workspaceId, recipientId)).toMatchObject({
      addressBlock: "address_opted_out",
    });
    expect(await hasOptedOut(token)).toBe(false);
  });

  it.each(["before", "after"] as const)(
    "never tells of the former owner of their email, who opted out %s it moved",
    async (when) => {
      const workspaceId = await createWorkspace();
      const userId = await createUser();
      const moving = newIdentifiers().email!;
      const formerId = await createContactWith(workspaceId, { email: moving });
      const former = await createDeliveredRecipient(workspaceId, formerId, { toAddress: moving });
      if (when === "before") await optOutByListenToken(former.token, "unsubscribe_link");
      expect(
        await updateContact(workspaceId, formerId, withEmail(newIdentifiers().email!), userId),
      ).toMatchObject({ ok: true });
      const ownerId = await createContactWith(workspaceId, { email: moving });
      const owner = await createDeliveredRecipient(workspaceId, ownerId, { toAddress: moving });
      if (when === "after") await optOutByListenToken(former.token, "unsubscribe_link");

      const staysQuiet = async () => {
        expect((await findNotContactable(workspaceId, [ownerId])).get(ownerId)).toBe("opted_out");
        expect(await contactOptedOutAt(workspaceId, ownerId)).toBeNull();
        expect(await hasOptedOut(owner.token)).toBe(false);
      };
      await staysQuiet();
      // An edit carries the listed address over to their other addresses.
      await updateContact(workspaceId, ownerId, withEmail(moving), userId);
      await updateContact(workspaceId, ownerId, withEmail(newIdentifiers().email!), userId);
      await staysQuiet();
      expect(await hasOptedOut(former.token)).toBe(true);

      await optOutByListenToken(owner.token, "listening_page");
      expect(await hasOptedOut(owner.token)).toBe(true);
      expect(await contactOptedOutAt(workspaceId, ownerId)).not.toBeNull();
    },
  );

  it("still confirms it on every link of theirs after the contact is erased", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const { email } = newIdentifiers();
    const contactId = await createContactWith(workspaceId, { email });
    const used = await createDeliveredRecipient(workspaceId, contactId, { toAddress: email });
    const unused = await createDeliveredRecipient(workspaceId, contactId, { toAddress: email });
    const strangerId = await createContactWith(workspaceId, newIdentifiers());
    const stranger = await createDeliveredRecipient(workspaceId, strangerId);
    await optOutByListenToken(used.token, "listening_page");

    await eraseContact(workspaceId, contactId, userId);
    await eraseContact(workspaceId, strangerId, userId);
    expect(await hasOptedOut(used.token)).toBe(true);
    expect(await hasOptedOut(unused.token)).toBe(true);
    expect(await hasOptedOut(stranger.token)).toBe(false);
    const entries = (await optOutAudit(workspaceId)).filter(
      (row) => row.entity === "campaign_recipient",
    );
    expect(entries.map((row) => row.entityId).sort()).toEqual(
      [used.recipientId, unused.recipientId].sort(),
    );
    expect(JSON.stringify(entries)).not.toContain(email);
    expect(JSON.stringify(entries)).not.toContain(contactId);
  });

  it("confirms an opt-out from the link of an erased contact, and only on that link", async () => {
    const workspaceId = await createWorkspace();
    const userId = await createUser();
    const erased = await Promise.all(
      [0, 1].map(async () => {
        const { email } = newIdentifiers();
        const contactId = await createContactWith(workspaceId, { email });
        const link = await createDeliveredRecipient(workspaceId, contactId, { toAddress: email });
        return { contactId, token: link.token };
      }),
    );
    for (const { contactId } of erased) await eraseContact(workspaceId, contactId, userId);
    const [mine, theirs] = erased.map(({ token }) => token) as [string, string];
    expect(await hasOptedOut(mine)).toBe(false);

    await optOutByListenToken(mine, "listening_page");
    expect(await hasOptedOut(mine)).toBe(true);
    expect(await hasOptedOut(theirs)).toBe(false);
  });

  it("confirms it when the erasure had no address left to keep, and records it once", async () => {
    const workspaceId = await createWorkspace();
    const { instagram } = newIdentifiers();
    const first = await createContactWith(workspaceId, { ...newIdentifiers(), instagram });
    const second = await createContactWith(workspaceId, { instagram });
    const { recipientId, token } = await createDeliveredRecipient(workspaceId, second, {
      channel: "instagram",
      toAddress: instagram,
    });
    // The shared address is listed already, so the erasure keeps no code of it.
    await recordOptOut(workspaceId, first, byRecipient);
    await eraseContact(workspaceId, second, await createUser());
    expect(await hasOptedOut(token)).toBe(false);

    for (let press = 0; press < 2; press += 1) await optOutByListenToken(token, "listening_page");
    expect(await hasOptedOut(token)).toBe(true);
    expect(
      (await optOutAudit(workspaceId)).filter((row) => row.entity === "campaign_recipient"),
    ).toEqual([
      {
        actorKind: "recipient",
        actorUserId: null,
        action: "contact.opted_out",
        entity: "campaign_recipient",
        entityId: recipientId,
        meta: { source: "listening_page", channels: [], added: 0 },
      },
    ]);
  });

  it("confirms it for a contact without any address left", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, {});
    const { token } = await createDeliveredRecipient(workspaceId, contactId);
    await optOutByListenToken(token, "listening_page");
    expect(await hasOptedOut(token)).toBe(true);
  });

  it("is false for unknown and malformed tokens", async () => {
    expect(await hasOptedOut(generateListenToken().token)).toBe(false);
    expect(await hasOptedOut("not-a-token")).toBe(false);
  });
});

describe("optOutSenderName", () => {
  it("names the artist only while the listening link is open", async () => {
    const workspaceId = await createWorkspace();
    await setArtistName(workspaceId, "Nova Lights");
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const open = await createDeliveredRecipient(workspaceId, contactId);
    const expired = await createDeliveredRecipient(
      workspaceId,
      await createContactWith(workspaceId, newIdentifiers()),
      { expiresAt: new Date(Date.now() - HOUR) },
    );
    const revoked = await createDeliveredRecipient(
      workspaceId,
      await createContactWith(workspaceId, newIdentifiers()),
      { revokedAt: new Date(Date.now() - HOUR) },
    );

    expect(await optOutSenderName(open.token)).toBe("Nova Lights");
    // Expired, revoked and unknown tokens look the same (CLAUDE.md §10).
    expect(await optOutSenderName(expired.token)).toBeNull();
    expect(await optOutSenderName(revoked.token)).toBeNull();
    expect(await optOutSenderName(generateListenToken().token)).toBeNull();
    expect(await optOutSenderName("not-a-token")).toBeNull();
  });

  it("returns null when the artist has no profile yet", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContactWith(workspaceId, newIdentifiers());
    const { token } = await createDeliveredRecipient(workspaceId, contactId);
    expect(await optOutSenderName(token)).toBeNull();
  });
});
