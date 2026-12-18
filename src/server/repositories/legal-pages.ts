import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { legalPage } from "@/server/db/schema";
import type { LegalPageSlug } from "@/server/domain/legal-pages";
import { recordAdminAudit } from "./admin-audit";

export interface LegalPage {
  slug: LegalPageSlug;
  /** The draft. */
  body: string;
  publishedBody: string | null;
  publishedAt: Date | null;
}

const pageColumns = {
  slug: legalPage.slug,
  body: legalPage.body,
  publishedBody: legalPage.publishedBody,
  publishedAt: legalPage.publishedAt,
};

/** Pages an admin has saved or published, for the admin area. */
export async function listLegalPages(): Promise<LegalPage[]> {
  return db().select(pageColumns).from(legalPage).orderBy(legalPage.slug);
}

export async function getLegalPage(slug: LegalPageSlug): Promise<LegalPage | null> {
  const [row] = await db().select(pageColumns).from(legalPage).where(eq(legalPage.slug, slug));
  return row ?? null;
}

export interface PublishedLegalPage {
  body: string;
  publishedAt: Date;
}

/** What visitors may read; never the draft. */
export async function getPublishedLegalPage(
  slug: LegalPageSlug,
): Promise<PublishedLegalPage | null> {
  const [row] = await db()
    .select({ body: legalPage.publishedBody, publishedAt: legalPage.publishedAt })
    .from(legalPage)
    .where(and(eq(legalPage.slug, slug), isNotNull(legalPage.publishedAt)));
  if (!row || row.body === null || row.publishedAt === null) return null;
  return { body: row.body, publishedAt: row.publishedAt };
}

export async function publishedLegalSlugs(): Promise<LegalPageSlug[]> {
  const rows = await db()
    .select({ slug: legalPage.slug })
    .from(legalPage)
    .where(isNotNull(legalPage.publishedAt))
    .orderBy(legalPage.slug);
  return rows.map((row) => row.slug);
}

interface LegalPageEdit {
  slug: LegalPageSlug;
  body: string;
  actorUserId: string;
}

/** Saves the draft only: visitors keep reading the published text. */
export async function saveLegalPage({ slug, body, actorUserId }: LegalPageEdit): Promise<void> {
  const draft = { body, updatedBy: actorUserId, updatedAt: new Date() };
  await db()
    .insert(legalPage)
    .values({ slug, ...draft })
    .onConflictDoUpdate({ target: legalPage.slug, set: draft });
}

/** Saves this text and shows it to visitors. */
export async function publishLegalPage({ slug, body, actorUserId }: LegalPageEdit): Promise<void> {
  const now = new Date();
  const published = {
    body,
    publishedBody: body,
    publishedAt: now,
    updatedBy: actorUserId,
    updatedAt: now,
  };
  await db().transaction(async (tx) => {
    await tx
      .insert(legalPage)
      .values({ slug, ...published })
      .onConflictDoUpdate({ target: legalPage.slug, set: published });
    await recordAdminAudit(
      { actorUserId, action: "legal_page_published", targetType: "legal_page", targetId: slug },
      tx,
    );
  });
}
