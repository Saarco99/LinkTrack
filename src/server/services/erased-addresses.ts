import "server-only";
import { randomBytes } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { stableIndex } from "@/server/crypto/blind-index";
import { decrypt, encrypt } from "@/server/crypto/encryption";
import type { Keyring } from "@/server/crypto/keyring";
import type { Database } from "@/server/db/client";
import { erasedAddress, erasedAddressKey, listenLink, suppression } from "@/server/db/schema";
import type { SuppressionChannel } from "@/server/db/schema/contacts";
import { suppressionIndexInput, type SuppressionIdentifier } from "@/server/domain/suppression";
import type { SuppressionSource } from "./suppression";

/*
 * Opting out after the contact was erased (ADR-0003 §6). Someone may still
 * hold an email whose unsubscribe link works, while every readable trace of
 * their address is gone. For them alone a one-way code of the address waits
 * with the link. Nothing reads it until the link is used to opt out; then it
 * moves to the opt-out list, where it blocks the address like any other entry.
 * The same goes for their catalog page, whose link is deleted with the contact:
 * the hash of its token waits with the code, and opens nothing but the opt-out.
 *
 * The code cannot be computed again under a new ENCRYPTION_KEY, because the
 * address is unknown. So it is keyed with a random key of the workspace, and
 * only that key is encrypted with ENCRYPTION_KEY and rotated.
 */

type Reader = Pick<Database, "select">;
type Writer = Pick<Database, "select" | "insert" | "delete">;

const KEY_BYTES = 32;

async function loadKey(reader: Reader, workspaceId: string, ring: Keyring): Promise<Buffer | null> {
  const [row] = await reader
    .select({ key: erasedAddressKey.keyEncrypted })
    .from(erasedAddressKey)
    .where(eq(erasedAddressKey.workspaceId, workspaceId));
  return row ? Buffer.from(decrypt("erased-address-key", row.key, ring), "base64") : null;
}

function codeOf(key: Buffer, workspaceId: string, identifier: SuppressionIdentifier): string {
  return stableIndex(key, suppressionIndexInput({ workspaceId, ...identifier }));
}

/**
 * How this workspace's opt-out list names an address whose contact was erased
 * before the opt-out; null when no such code was ever made here.
 */
export async function erasedAddressCoder(
  reader: Reader,
  workspaceId: string,
  ring: Keyring,
): Promise<((identifier: SuppressionIdentifier) => string) | null> {
  const key = await loadKey(reader, workspaceId, ring);
  return key && ((identifier) => codeOf(key, workspaceId, identifier));
}

/** An address, and the link in a message to it that its opt-out can come from. */
export type KeptAddress = { identifier: SuppressionIdentifier } & (
  { listenLinkId: string } | { catalogTokenHash: string }
);

/** Stores the codes with their links, inside the erasure's own transaction. */
export async function keepErasedAddresses(
  tx: Writer,
  workspaceId: string,
  kept: readonly KeptAddress[],
  ring: Keyring,
): Promise<void> {
  if (kept.length === 0) return;
  await tx
    .insert(erasedAddressKey)
    .values({
      workspaceId,
      keyEncrypted: encrypt("erased-address-key", randomBytes(KEY_BYTES).toString("base64"), ring),
    })
    .onConflictDoNothing();
  const key = await loadKey(tx, workspaceId, ring);
  if (!key) throw new Error("erased address key missing after insert");
  await tx
    .insert(erasedAddress)
    .values(
      kept.map(({ identifier, ...link }) => ({
        workspaceId,
        ...link,
        channel: identifier.channel,
        valueHmac: codeOf(key, workspaceId, identifier),
      })),
    )
    .onConflictDoNothing();
}

/** Changes to the codes of one workspace take turns. */
async function lockCodes(tx: Reader, workspaceId: string): Promise<void> {
  await tx
    .select({ workspaceId: erasedAddressKey.workspaceId })
    .from(erasedAddressKey)
    .where(eq(erasedAddressKey.workspaceId, workspaceId))
    .for("update");
}

async function deleteCodes(
  tx: Writer,
  workspaceId: string,
  codes: readonly { channel: SuppressionChannel; valueHmac: string }[],
): Promise<void> {
  await tx
    .delete(erasedAddress)
    .where(
      and(
        eq(erasedAddress.workspaceId, workspaceId),
        or(
          ...codes.map((code) =>
            and(
              eq(erasedAddress.channel, code.channel),
              eq(erasedAddress.valueHmac, code.valueHmac),
            ),
          ),
        ),
      ),
    );
}

/**
 * Drops the codes of addresses that just joined the opt-out list on their own,
 * such as when the person was added again and opted out with a newer link.
 */
export async function dropErasedAddresses(
  tx: Writer,
  workspaceId: string,
  identifiers: readonly SuppressionIdentifier[],
  ring: Keyring,
): Promise<void> {
  const erasedCode = await erasedAddressCoder(tx, workspaceId, ring);
  if (!erasedCode || identifiers.length === 0) return;
  await lockCodes(tx, workspaceId);
  await deleteCodes(
    tx,
    workspaceId,
    identifiers.map((identifier) => ({
      channel: identifier.channel,
      valueHmac: erasedCode(identifier),
    })),
  );
}

/**
 * What is left of a deleted catalog link, while it has codes. Any workspace:
 * the token is the only key a visitor has.
 */
export async function findErasedCatalogLink(
  reader: Reader,
  tokenHash: string,
): Promise<{ workspaceId: string; tokenHash: string | null } | null> {
  const [row] = await reader
    .select({
      workspaceId: erasedAddress.workspaceId,
      tokenHash: erasedAddress.catalogTokenHash,
    })
    .from(erasedAddress)
    .where(eq(erasedAddress.catalogTokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}

/**
 * The opt-out itself: moves the codes kept for this recipient's link, or for
 * this catalog link, to the opt-out list, and drops the same codes kept for
 * other links, which have nothing left to do. Returns the channels now
 * blocked; none when nothing was kept, or it was moved before.
 */
export async function suppressErasedAddresses(
  tx: Writer,
  workspaceId: string,
  link: { campaignRecipientId: string } | { catalogTokenHash: string },
  source: SuppressionSource,
): Promise<SuppressionChannel[]> {
  // Also takes turns with an opt-out from another link of the same person.
  await lockCodes(tx, workspaceId);
  const kept = await tx
    .select({ channel: erasedAddress.channel, valueHmac: erasedAddress.valueHmac })
    .from(erasedAddress)
    .where(
      and(
        eq(erasedAddress.workspaceId, workspaceId),
        "catalogTokenHash" in link
          ? eq(erasedAddress.catalogTokenHash, link.catalogTokenHash)
          : inArray(
              erasedAddress.listenLinkId,
              tx
                .select({ id: listenLink.id })
                .from(listenLink)
                .where(
                  and(
                    eq(listenLink.workspaceId, workspaceId),
                    eq(listenLink.campaignRecipientId, link.campaignRecipientId),
                  ),
                ),
            ),
      ),
    );
  if (kept.length === 0) return [];
  await tx
    .insert(suppression)
    .values(kept.map((row) => ({ workspaceId, ...row, valueEncrypted: null, source })))
    .onConflictDoNothing();
  await deleteCodes(tx, workspaceId, kept);
  return kept.map((row) => row.channel);
}
