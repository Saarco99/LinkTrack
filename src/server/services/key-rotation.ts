import { and, asc, eq, gt, isNotNull, or, sql } from "drizzle-orm";
import { blindIndex } from "@/server/crypto/blind-index";
import {
  currentKeyPrefix,
  decrypt,
  DecryptionError,
  encrypt,
  type DecryptionFailure,
  type EncryptionPurpose,
} from "@/server/crypto/encryption";
import { keyring, type Keyring } from "@/server/crypto/keyring";
import { db, type Database } from "@/server/db/client";
import { pgErrorCode, PG_UNIQUE_VIOLATION } from "@/server/db/errors";
import {
  auditLog,
  billingConnection,
  catalogLink,
  channelAccount,
  erasedAddressKey,
  pushKey,
  soundcloudConnection,
  suppression,
  trackAsset,
  watermarkKey,
} from "@/server/db/schema";
import { suppressionIndexInput } from "@/server/domain/suppression";

export interface RotationCounts {
  reEncrypted: number;
  /** Suppression rows dropped because the same entry already existed under the new key. */
  merged: number;
  failed: number;
}

export interface RotationReport {
  keyId: string;
  total: RotationCounts;
  failures: Partial<Record<DecryptionFailure, number>>;
  byWorkspace: Map<string, RotationCounts>;
}

const FIRST_ID = "00000000-0000-0000-0000-000000000000";

interface Row {
  id: string;
  workspaceId: string;
  value: string;
}

type Outcome = "reEncrypted" | "merged" | "skipped";

function emptyCounts(): RotationCounts {
  return { reEncrypted: 0, merged: 0, failed: 0 };
}

class Tally {
  readonly total = emptyCounts();
  readonly failures: Partial<Record<DecryptionFailure, number>> = {};
  readonly byWorkspace = new Map<string, RotationCounts>();

  add(workspaceId: string, outcome: Exclude<Outcome, "skipped"> | "failed") {
    let counts = this.byWorkspace.get(workspaceId);
    if (!counts) {
      counts = emptyCounts();
      this.byWorkspace.set(workspaceId, counts);
    }
    counts[outcome] += 1;
    this.total[outcome] += 1;
  }

  fail(workspaceId: string, reason: DecryptionFailure) {
    this.add(workspaceId, "failed");
    this.failures[reason] = (this.failures[reason] ?? 0) + 1;
  }
}

/** A secret there is one of for the whole site, so it has no workspace to log it under. */
async function rotateSiteSecret(
  tally: Tally,
  value: string | null | undefined,
  save: (value: string) => Promise<unknown>,
) {
  if (!value) return;
  try {
    await save(value);
    tally.total.reEncrypted += 1;
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    tally.total.failed += 1;
    tally.failures[error.reason] = (tally.failures[error.reason] ?? 0) + 1;
  }
}

/**
 * Visits every row not yet under the current key once, in id order. Each row is
 * its own statement, so the command can stop at any point and run again.
 */
async function rotateRows<T extends Row>(options: {
  tally: Tally;
  batchSize: number;
  nextBatch: (afterId: string) => Promise<T[]>;
  rotate: (row: T) => Promise<Outcome>;
}) {
  let afterId = FIRST_ID;
  for (;;) {
    const rows = await options.nextBatch(afterId);
    for (const row of rows) {
      try {
        const outcome = await options.rotate(row);
        if (outcome !== "skipped") options.tally.add(row.workspaceId, outcome);
      } catch (error) {
        if (!(error instanceof DecryptionError)) throw error;
        options.tally.fail(row.workspaceId, error.reason);
      }
    }
    const last = rows.at(-1);
    if (!last || rows.length < options.batchSize) return;
    afterId = last.id;
  }
}

/**
 * Re-encrypts every encrypted column under the current ENCRYPTION_KEY and
 * recomputes blind indexes. Values under a key missing from the ring are
 * counted as failed and left untouched.
 */
export async function rotateEncryptionKey(
  options: { database?: Database; ring?: Keyring; batchSize?: number } = {},
): Promise<RotationReport> {
  const database = options.database ?? db();
  const ring = options.ring ?? keyring();
  const batchSize = options.batchSize ?? 200;
  const prefix = currentKeyPrefix(ring);
  const indexPrefix = `${ring.current.id}.`;
  const tally = new Tally();

  const reEncrypt = (purpose: EncryptionPurpose, value: string) =>
    encrypt(purpose, decrypt(purpose, value, ring), ring);

  await rotateRows({
    tally,
    batchSize,
    nextBatch: (afterId) =>
      database
        .select({
          id: trackAsset.id,
          workspaceId: trackAsset.workspaceId,
          value: trackAsset.urlEncrypted,
        })
        .from(trackAsset)
        .where(
          and(
            gt(trackAsset.id, afterId),
            sql`not starts_with(${trackAsset.urlEncrypted}, ${prefix})`,
          ),
        )
        .orderBy(asc(trackAsset.id))
        .limit(batchSize),
    rotate: async (row) => {
      const updated = await database
        .update(trackAsset)
        // Keeps updated_at: re-encryption is not an edit by the artist.
        .set({
          urlEncrypted: reEncrypt("asset-url", row.value),
          updatedAt: sql`${trackAsset.updatedAt}`,
        })
        .where(and(eq(trackAsset.id, row.id), eq(trackAsset.urlEncrypted, row.value)))
        .returning({ id: trackAsset.id });
      return updated.length > 0 ? "reEncrypted" : "skipped";
    },
  });

  await rotateRows({
    tally,
    batchSize,
    nextBatch: (afterId) =>
      database
        .select({
          id: channelAccount.id,
          workspaceId: channelAccount.workspaceId,
          value: channelAccount.credentialsEncrypted,
        })
        .from(channelAccount)
        .where(
          and(
            gt(channelAccount.id, afterId),
            sql`not starts_with(${channelAccount.credentialsEncrypted}, ${prefix})`,
          ),
        )
        .orderBy(asc(channelAccount.id))
        .limit(batchSize),
    rotate: async (row) => {
      const updated = await database
        .update(channelAccount)
        .set({
          credentialsEncrypted: reEncrypt("credentials", row.value),
          updatedAt: sql`${channelAccount.updatedAt}`,
        })
        .where(
          and(eq(channelAccount.id, row.id), eq(channelAccount.credentialsEncrypted, row.value)),
        )
        .returning({ id: channelAccount.id });
      return updated.length > 0 ? "reEncrypted" : "skipped";
    },
  });

  // Connect SoundCloud's tokens. The workspace is the row's key.
  await rotateRows({
    tally,
    batchSize,
    nextBatch: async (afterId) =>
      (
        await database
          .select({
            id: soundcloudConnection.workspaceId,
            value: soundcloudConnection.tokensEncrypted,
          })
          .from(soundcloudConnection)
          .where(
            and(
              gt(soundcloudConnection.workspaceId, afterId),
              sql`not starts_with(${soundcloudConnection.tokensEncrypted}, ${prefix})`,
            ),
          )
          .orderBy(asc(soundcloudConnection.workspaceId))
          .limit(batchSize)
      ).flatMap((row) =>
        row.value === null ? [] : [{ ...row, value: row.value, workspaceId: row.id }],
      ),
    rotate: async (row) => {
      const updated = await database
        .update(soundcloudConnection)
        .set({
          tokensEncrypted: reEncrypt("credentials", row.value),
          updatedAt: sql`${soundcloudConnection.updatedAt}`,
        })
        .where(
          and(
            eq(soundcloudConnection.workspaceId, row.id),
            eq(soundcloudConnection.tokensEncrypted, row.value),
          ),
        )
        .returning({ id: soundcloudConnection.workspaceId });
      return updated.length > 0 ? "reEncrypted" : "skipped";
    },
  });

  await rotateRows({
    tally,
    batchSize,
    nextBatch: (afterId) =>
      database
        .select({
          id: watermarkKey.id,
          workspaceId: watermarkKey.workspaceId,
          value: watermarkKey.keyEncrypted,
        })
        .from(watermarkKey)
        .where(
          and(
            gt(watermarkKey.id, afterId),
            sql`not starts_with(${watermarkKey.keyEncrypted}, ${prefix})`,
          ),
        )
        .orderBy(asc(watermarkKey.id))
        .limit(batchSize),
    rotate: async (row) => {
      const updated = await database
        .update(watermarkKey)
        .set({ keyEncrypted: reEncrypt("watermark-key", row.value) })
        .where(and(eq(watermarkKey.id, row.id), eq(watermarkKey.keyEncrypted, row.value)))
        .returning({ id: watermarkKey.id });
      return updated.length > 0 ? "reEncrypted" : "skipped";
    },
  });

  await rotateRows({
    tally,
    batchSize,
    nextBatch: (afterId) =>
      database
        .select({
          id: catalogLink.id,
          workspaceId: catalogLink.workspaceId,
          value: sql<string>`${catalogLink.tokenEncrypted}`,
        })
        .from(catalogLink)
        .where(
          and(
            gt(catalogLink.id, afterId),
            isNotNull(catalogLink.tokenEncrypted),
            sql`not starts_with(${catalogLink.tokenEncrypted}, ${prefix})`,
          ),
        )
        .orderBy(asc(catalogLink.id))
        .limit(batchSize),
    rotate: async (row) => {
      const updated = await database
        .update(catalogLink)
        .set({
          tokenEncrypted: reEncrypt("catalog-token", row.value),
          updatedAt: sql`${catalogLink.updatedAt}`,
        })
        .where(and(eq(catalogLink.id, row.id), eq(catalogLink.tokenEncrypted, row.value)))
        .returning({ id: catalogLink.id });
      return updated.length > 0 ? "reEncrypted" : "skipped";
    },
  });

  await rotateRows({
    tally,
    batchSize,
    nextBatch: (afterId) =>
      database
        .select({
          id: suppression.id,
          workspaceId: suppression.workspaceId,
          value: sql<string>`${suppression.valueEncrypted}`,
          channel: suppression.channel,
        })
        .from(suppression)
        .where(
          and(
            gt(suppression.id, afterId),
            // Without a value, the row's code is under the workspace's own key.
            isNotNull(suppression.valueEncrypted),
            or(
              sql`not starts_with(${suppression.valueEncrypted}, ${prefix})`,
              sql`not starts_with(${suppression.valueHmac}, ${indexPrefix})`,
            ),
          ),
        )
        .orderBy(asc(suppression.id))
        .limit(batchSize),
    rotate: async (row) => {
      const value = decrypt("suppression", row.value, ring);
      const sameRow = and(eq(suppression.id, row.id), eq(suppression.valueEncrypted, row.value));
      try {
        const updated = await database
          .update(suppression)
          .set({
            valueEncrypted: encrypt("suppression", value, ring),
            valueHmac: blindIndex(
              "suppression",
              suppressionIndexInput({ workspaceId: row.workspaceId, channel: row.channel, value }),
              ring,
            ),
          })
          .where(sameRow)
          .returning({ id: suppression.id });
        return updated.length > 0 ? "reEncrypted" : "skipped";
      } catch (error) {
        if (pgErrorCode(error) !== PG_UNIQUE_VIOLATION) throw error;
        // The same opt-out was recorded again under the new key during the
        // rotation. One row is enough to honour it.
        await database.delete(suppression).where(sameRow);
        return "merged";
      }
    },
  });

  // The key of the codes kept for erased contacts. The codes stay as they are.
  await rotateRows({
    tally,
    batchSize,
    nextBatch: async (afterId) =>
      (
        await database
          .select({ id: erasedAddressKey.workspaceId, value: erasedAddressKey.keyEncrypted })
          .from(erasedAddressKey)
          .where(
            and(
              gt(erasedAddressKey.workspaceId, afterId),
              sql`not starts_with(${erasedAddressKey.keyEncrypted}, ${prefix})`,
            ),
          )
          .orderBy(asc(erasedAddressKey.workspaceId))
          .limit(batchSize)
      ).map((row) => ({ ...row, workspaceId: row.id })),
    rotate: async (row) => {
      const updated = await database
        .update(erasedAddressKey)
        .set({ keyEncrypted: reEncrypt("erased-address-key", row.value) })
        .where(
          and(
            eq(erasedAddressKey.workspaceId, row.id),
            eq(erasedAddressKey.keyEncrypted, row.value),
          ),
        )
        .returning({ id: erasedAddressKey.workspaceId });
      return updated.length > 0 ? "reEncrypted" : "skipped";
    },
  });

  // What the payment company signs its messages with.
  const webhookSecret = billingConnection.webhookSecretEncrypted;
  const [billing] = await database
    .select({ value: webhookSecret })
    .from(billingConnection)
    .where(sql`not starts_with(${webhookSecret}, ${prefix})`);
  await rotateSiteSecret(tally, billing?.value, (value) =>
    database
      .update(billingConnection)
      .set({ webhookSecretEncrypted: reEncrypt("billing", value) })
      .where(eq(webhookSecret, value)),
  );

  // What LinkTrack signs notifications for phones with.
  const signingKey = pushKey.privateKeyEncrypted;
  const [push] = await database
    .select({ value: signingKey })
    .from(pushKey)
    .where(sql`not starts_with(${signingKey}, ${prefix})`);
  await rotateSiteSecret(tally, push?.value, (value) =>
    database
      .update(pushKey)
      .set({ privateKeyEncrypted: reEncrypt("push-key", value) })
      .where(eq(signingKey, value)),
  );

  const auditRows = [...tally.byWorkspace].map(([workspaceId, counts]) => ({
    workspaceId,
    actorKind: "system" as const,
    action: "encryption_key.rotated",
    meta: { keyId: ring.current.id, ...counts },
  }));
  if (auditRows.length > 0) await database.insert(auditLog).values(auditRows);

  return {
    keyId: ring.current.id,
    total: tally.total,
    failures: tally.failures,
    byWorkspace: tally.byWorkspace,
  };
}
