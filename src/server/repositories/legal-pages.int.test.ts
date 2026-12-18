import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { adminAuditEvent, legalPage, user } from "@/server/db/schema";
import {
  getLegalPage,
  getPublishedLegalPage,
  listLegalPages,
  publishLegalPage,
  publishedLegalSlugs,
  saveLegalPage,
} from "./legal-pages";

async function createAdmin(): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({ name: "Ada Admin", email: `admin-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("insert returned nothing");
  return row.id;
}

async function publishEvents(actorUserId: string) {
  return db()
    .select({ targetType: adminAuditEvent.targetType, targetId: adminAuditEvent.targetId })
    .from(adminAuditEvent)
    .where(
      and(
        eq(adminAuditEvent.actorUserId, actorUserId),
        eq(adminAuditEvent.action, "legal_page_published"),
      ),
    );
}

beforeEach(async () => {
  await db().delete(legalPage);
});

describe("legal pages", () => {
  it("shows visitors nothing until a page is published", async () => {
    const actorUserId = await createAdmin();
    expect(await getPublishedLegalPage("terms")).toBeNull();

    await saveLegalPage({ slug: "terms", body: "# Terms\n\nDraft.", actorUserId });

    expect(await getLegalPage("terms")).toMatchObject({
      body: "# Terms\n\nDraft.",
      publishedBody: null,
      publishedAt: null,
    });
    expect(await getPublishedLegalPage("terms")).toBeNull();
    expect(await publishedLegalSlugs()).toEqual([]);
    expect(await publishEvents(actorUserId)).toEqual([]);
  });

  it("publishes one page, writes it in the log, and keeps later drafts private", async () => {
    const actorUserId = await createAdmin();
    await saveLegalPage({ slug: "terms", body: "Draft.", actorUserId });
    await publishLegalPage({ slug: "terms", body: "Version one.", actorUserId });

    const published = await getPublishedLegalPage("terms");
    expect(published).toMatchObject({ body: "Version one." });
    expect(published?.publishedAt).toBeInstanceOf(Date);
    expect(await publishedLegalSlugs()).toEqual(["terms"]);
    expect(await getPublishedLegalPage("privacy")).toBeNull();
    expect(await publishEvents(actorUserId)).toEqual([
      { targetType: "legal_page", targetId: "terms" },
    ]);

    await saveLegalPage({ slug: "terms", body: "Version two, not ready.", actorUserId });
    expect(await getPublishedLegalPage("terms")).toEqual(published);
    expect(await listLegalPages()).toMatchObject([
      { slug: "terms", body: "Version two, not ready.", publishedBody: "Version one." },
    ]);

    await publishLegalPage({ slug: "terms", body: "Version two.", actorUserId });
    expect(await getPublishedLegalPage("terms")).toMatchObject({ body: "Version two." });
    expect(await publishEvents(actorUserId)).toHaveLength(2);
  });

  it("publishes a page that was never saved as a draft", async () => {
    const actorUserId = await createAdmin();
    await publishLegalPage({ slug: "refunds", body: "Thirty days.", actorUserId });
    expect(await getLegalPage("refunds")).toMatchObject({
      body: "Thirty days.",
      publishedBody: "Thirty days.",
    });
  });
});
