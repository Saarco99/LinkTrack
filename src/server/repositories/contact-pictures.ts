import "server-only";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { contact } from "@/server/db/schema";

export interface PictureTarget {
  workspaceId: string;
  contactId: string;
  soundcloudUrl: string;
}

/**
 * Active contacts, in every workspace, with a SoundCloud profile nobody has
 * looked up yet. In random order, so profiles that keep failing cannot hold
 * back the rest.
 */
export async function contactsWithoutPicture(limit: number): Promise<PictureTarget[]> {
  const rows = await db()
    .select({
      workspaceId: contact.workspaceId,
      contactId: contact.id,
      soundcloudUrl: contact.soundcloudUrl,
    })
    .from(contact)
    .where(
      and(
        isNotNull(contact.soundcloudUrl),
        isNull(contact.soundcloudAvatarUrl),
        isNull(contact.soundcloudAvatarCheckedAt),
        isNull(contact.archivedAt),
        // Sample profiles are fictional: never looked up on SoundCloud.
        eq(contact.isSample, false),
      ),
    )
    .orderBy(sql`random()`)
    .limit(limit);
  return rows.flatMap(({ soundcloudUrl, ...row }) =>
    soundcloudUrl === null ? [] : [{ ...row, soundcloudUrl }],
  );
}

/** Saves what the lookup found, unless the contact's link changed in the meantime. */
export async function saveContactPicture(
  { workspaceId, contactId, soundcloudUrl }: PictureTarget,
  avatarUrl: string | null,
): Promise<void> {
  await db()
    .update(contact)
    .set({ soundcloudAvatarUrl: avatarUrl, soundcloudAvatarCheckedAt: new Date() })
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        eq(contact.id, contactId),
        eq(contact.soundcloudUrl, soundcloudUrl),
        isNull(contact.soundcloudAvatarUrl),
      ),
    );
}
