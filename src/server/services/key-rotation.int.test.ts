import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createContact,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { createDeliveredRecipient } from "@tests/integration/opt-out-fixtures";
import { blindIndex } from "@/server/crypto/blind-index";
import { decrypt, encrypt, usesCurrentKey } from "@/server/crypto/encryption";
import { createKeyring, type Keyring } from "@/server/crypto/keyring";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  auditLog,
  billingConnection,
  campaignRecipient,
  catalogLink,
  channelAccount,
  listenLink,
  message,
  pushKey,
  suppression,
  trackAsset,
  watermarkKey,
} from "@/server/db/schema";
import { NO_PRODUCTS } from "@/server/domain/billing";
import { suppressionIndexInput } from "@/server/domain/suppression";
import { keepErasedAddresses } from "./erased-addresses";
import { rotateEncryptionKey } from "./key-rotation";
import { optOutByCatalogToken } from "./opt-out";
import { findNotContactable, recordRecipientOptOut } from "./suppression";

const oldKey = Buffer.alloc(32, 21).toString("base64");
const newKey = Buffer.alloc(32, 22).toString("base64");
const strayKey = Buffer.alloc(32, 23).toString("base64");
const oldRing = createKeyring(oldKey);
const rotatingRing = createKeyring(newKey, [oldKey]);
const newRing = createKeyring(newKey);

const ASSET_URL = "https://www.dropbox.com/scl/fi/example/night-drive.wav?rlkey=fixture&raw=1";

async function insertAsset(workspaceId: string, urlEncrypted: string) {
  const trackId = await createTrack(workspaceId);
  const [row] = await db()
    .insert(trackAsset)
    .values({
      workspaceId,
      trackId,
      kind: "dropbox",
      purpose: "stream",
      urlEncrypted,
      urlDisplay: "dropbox.com/…/night-drive.wav",
    })
    .returning({ id: trackAsset.id, updatedAt: trackAsset.updatedAt });
  if (!row) throw new Error("asset insert returned no row");
  return row;
}

async function insertSuppression(workspaceId: string, value: string, ring: Keyring) {
  await db()
    .insert(suppression)
    .values({
      workspaceId,
      channel: "email",
      source: "unsubscribe_link",
      valueEncrypted: encrypt("suppression", value, ring),
      valueHmac: blindIndex(
        "suppression",
        suppressionIndexInput({ workspaceId, channel: "email", value }),
        ring,
      ),
    });
}

describe("rotateEncryptionKey", () => {
  it("re-encrypts every encrypted column and recomputes blind indexes", async () => {
    const workspaceId = await createWorkspace();
    const asset = await insertAsset(workspaceId, encrypt("asset-url", ASSET_URL, oldRing));
    const accountId = await createChannelAccount(
      workspaceId,
      encrypt("credentials", '{"smtpPassword":"fixture"}', oldRing),
    );
    await insertSuppression(workspaceId, "former-fan@example.com", oldRing);
    const markKey = "0b0fa6bff50d4a1ea784bc557aeb8efb";
    await db()
      .insert(watermarkKey)
      .values({ workspaceId, keyEncrypted: encrypt("watermark-key", markKey, oldRing) });

    // A small batch size makes the run page through the tables.
    const report = await rotateEncryptionKey({ ring: rotatingRing, batchSize: 2 });
    expect(report.keyId).toBe(newRing.current.id);
    expect(report.byWorkspace.get(workspaceId)).toEqual({ reEncrypted: 4, merged: 0, failed: 0 });

    const [assetRow] = await db()
      .select({ url: trackAsset.urlEncrypted, updatedAt: trackAsset.updatedAt })
      .from(trackAsset)
      .where(eq(trackAsset.id, asset.id));
    expect(usesCurrentKey(assetRow!.url, newRing)).toBe(true);
    expect(decrypt("asset-url", assetRow!.url, newRing)).toBe(ASSET_URL);
    expect(assetRow!.updatedAt).toEqual(asset.updatedAt);

    const [accountRow] = await db()
      .select({ credentials: channelAccount.credentialsEncrypted })
      .from(channelAccount)
      .where(eq(channelAccount.id, accountId));
    expect(decrypt("credentials", accountRow!.credentials, newRing)).toBe(
      '{"smtpPassword":"fixture"}',
    );

    const [suppressionRow] = await db()
      .select({ value: suppression.valueEncrypted, hmac: suppression.valueHmac })
      .from(suppression)
      .where(eq(suppression.workspaceId, workspaceId));
    expect(decrypt("suppression", suppressionRow!.value!, newRing)).toBe("former-fan@example.com");
    expect(suppressionRow!.hmac).toBe(
      blindIndex(
        "suppression",
        suppressionIndexInput({ workspaceId, channel: "email", value: "former-fan@example.com" }),
        newRing,
      ),
    );

    const [keyRow] = await db()
      .select({ key: watermarkKey.keyEncrypted })
      .from(watermarkKey)
      .where(eq(watermarkKey.workspaceId, workspaceId));
    expect(decrypt("watermark-key", keyRow!.key, newRing)).toBe(markKey);

    const audit = await db()
      .select({ action: auditLog.action, meta: auditLog.meta })
      .from(auditLog)
      .where(eq(auditLog.workspaceId, workspaceId));
    expect(audit).toEqual([
      {
        action: "encryption_key.rotated",
        meta: { keyId: newRing.current.id, reEncrypted: 4, merged: 0, failed: 0 },
      },
    ]);

    // Running again finds nothing left to do for this workspace.
    const again = await rotateEncryptionKey({ ring: rotatingRing });
    expect(again.byWorkspace.get(workspaceId)).toBeUndefined();
  });

  it("leaves a value under an unknown key untouched and reports it", async () => {
    const workspaceId = await createWorkspace();
    const stray = encrypt("asset-url", ASSET_URL, createKeyring(strayKey));
    const asset = await insertAsset(workspaceId, stray);

    const report = await rotateEncryptionKey({ ring: rotatingRing });
    expect(report.byWorkspace.get(workspaceId)).toEqual({ reEncrypted: 0, merged: 0, failed: 1 });
    expect(report.failures.unknown_key).toBeGreaterThanOrEqual(1);

    const [row] = await db()
      .select({ url: trackAsset.urlEncrypted })
      .from(trackAsset)
      .where(eq(trackAsset.id, asset.id));
    expect(row!.url).toBe(stray);
  });

  it("keeps one suppression row when the same opt-out exists under both keys", async () => {
    const workspaceId = await createWorkspace();
    await insertSuppression(workspaceId, "twice@example.com", oldRing);
    await insertSuppression(workspaceId, "twice@example.com", newRing);

    const report = await rotateEncryptionKey({ ring: rotatingRing });
    expect(report.byWorkspace.get(workspaceId)).toEqual({ reEncrypted: 0, merged: 1, failed: 0 });

    const rows = await db()
      .select({ value: suppression.valueEncrypted })
      .from(suppression)
      .where(and(eq(suppression.workspaceId, workspaceId), eq(suppression.channel, "email")));
    expect(rows).toHaveLength(1);
    expect(decrypt("suppression", rows[0]!.value!, newRing)).toBe("twice@example.com");
  });

  it("keeps an opt-out possible, and then honoured, after the contact was erased", async () => {
    const workspaceId = await createWorkspace();
    const email = "erased-fan@example.com";
    const contactId = await createContact(workspaceId, email);
    const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
      toAddress: email,
    });
    const [link] = await db()
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(eq(listenLink.campaignRecipientId, recipientId));
    await keepErasedAddresses(
      db(),
      workspaceId,
      [{ listenLinkId: link!.id, identifier: { channel: "email", value: email } }],
      oldRing,
    );
    // What erasing does besides, so that only the code is left.
    await db()
      .update(message)
      .set({ toAddress: null })
      .where(eq(message.campaignRecipientId, recipientId));
    await db()
      .update(campaignRecipient)
      .set({ contactId: null })
      .where(eq(campaignRecipient.id, recipientId));
    const blocked = async (ring: Keyring) =>
      (await findNotContactable(workspaceId, [contactId], { ring })).get(contactId);

    const report = await rotateEncryptionKey({ ring: rotatingRing });
    expect(report.byWorkspace.get(workspaceId)).toEqual({ reEncrypted: 1, merged: 0, failed: 0 });
    expect(await blocked(newRing)).toBeUndefined();

    expect(
      await recordRecipientOptOut(workspaceId, recipientId, "unsubscribe_link", { ring: newRing }),
    ).toEqual({ ok: true, added: 1 });
    expect(await blocked(newRing)).toBe("opted_out");

    // Rotated once more, now that the code is on the opt-out list.
    const nextRing = createKeyring(strayKey, [newKey]);
    await rotateEncryptionKey({ ring: nextRing });
    expect(await blocked(createKeyring(strayKey))).toBe("opted_out");
  });

  it("does the same for an opt-out from the erased contact's catalog page", async () => {
    const workspaceId = await createWorkspace();
    const email = "erased-listener@example.com";
    const { token, hash } = generateListenToken();
    await keepErasedAddresses(
      db(),
      workspaceId,
      [{ catalogTokenHash: hash, identifier: { channel: "email", value: email } }],
      oldRing,
    );
    await rotateEncryptionKey({ ring: rotatingRing });

    await optOutByCatalogToken(token, { ring: newRing });

    const again = await createContact(workspaceId, email);
    expect((await findNotContactable(workspaceId, [again], { ring: newRing })).get(again)).toBe(
      "opted_out",
    );
  });

  it("re-encrypts the kept catalog token", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContact(workspaceId);
    const token = "CatalogTokenFixture000";
    await db()
      .insert(catalogLink)
      .values({
        workspaceId,
        contactId,
        tokenHash: "h".repeat(43),
        tokenEncrypted: encrypt("catalog-token", token, oldRing),
      });

    const report = await rotateEncryptionKey({ ring: rotatingRing });
    expect(report.byWorkspace.get(workspaceId)).toEqual({ reEncrypted: 1, merged: 0, failed: 0 });
    const [row] = await db()
      .select({ value: catalogLink.tokenEncrypted })
      .from(catalogLink)
      .where(eq(catalogLink.contactId, contactId));
    expect(decrypt("catalog-token", row!.value!, newRing)).toBe(token);
  });

  it("re-encrypts the payment company's webhook secret", async () => {
    // One row for the whole site, so other test files may have left one.
    await db().delete(billingConnection);
    const secret = "webhook-secret-fixture";
    await db()
      .insert(billingConnection)
      .values({
        provider: "fake",
        products: NO_PRODUCTS,
        webhookSecretEncrypted: encrypt("billing", secret, oldRing),
      });
    try {
      await rotateEncryptionKey({ ring: rotatingRing });
      const [row] = await db()
        .select({ value: billingConnection.webhookSecretEncrypted })
        .from(billingConnection);
      expect(usesCurrentKey(row!.value!, newRing)).toBe(true);
      expect(decrypt("billing", row!.value!, newRing)).toBe(secret);
    } finally {
      // Under a key of this test's own, no other file could read it.
      await db().delete(billingConnection);
    }
  });

  it("re-encrypts the key that notifications for phones are signed with", async () => {
    await db().delete(pushKey);
    await db()
      .insert(pushKey)
      .values({
        publicKey: "public-fixture",
        privateKeyEncrypted: encrypt("push-key", "private-fixture", oldRing),
      });
    try {
      await rotateEncryptionKey({ ring: rotatingRing });
      const [row] = await db().select().from(pushKey);
      expect(usesCurrentKey(row!.privateKeyEncrypted, newRing)).toBe(true);
      expect(decrypt("push-key", row!.privateKeyEncrypted, newRing)).toBe("private-fixture");
      // The browsers know this one, and it must not change.
      expect(row!.publicKey).toBe("public-fixture");
    } finally {
      await db().delete(pushKey);
    }
  });
});
