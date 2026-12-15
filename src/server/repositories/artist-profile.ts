import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { artistProfile, type ArtistLinks } from "@/server/db/schema";
import type { ArtistProfileInput } from "@/server/domain/artist-profile";

export interface ArtistProfile {
  displayName: string;
  bio: string | null;
  signature: string | null;
  links: ArtistLinks;
}

export async function getArtistProfile(workspaceId: string): Promise<ArtistProfile | null> {
  const [row] = await db()
    .select({
      displayName: artistProfile.displayName,
      bio: artistProfile.bio,
      signature: artistProfile.signature,
      links: artistProfile.links,
    })
    .from(artistProfile)
    .where(eq(artistProfile.workspaceId, workspaceId));
  return row ?? null;
}

export async function saveArtistProfile(
  workspaceId: string,
  input: ArtistProfileInput,
): Promise<void> {
  const values = {
    displayName: input.displayName,
    bio: input.bio ?? null,
    signature: input.signature ?? null,
    links: input.links,
  };
  await db()
    .insert(artistProfile)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({ target: artistProfile.workspaceId, set: values });
}
