import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createContact,
  createTrack,
  createWorkspace,
  expectPgError,
} from "@tests/integration/fixtures";
import { createListenFixture } from "@tests/integration/listening-fixtures";
import { db } from "@/server/db/client";
import { PG_CHECK_VIOLATION } from "@/server/db/errors";
import { catalogLink, contact, downloadMark } from "@/server/db/schema";

// Fictional data only (CLAUDE.md §9).

const MARK = "0123456789abcdef0123456789abcdef";

describe("catalog schema", () => {
  it("keeps a download mark with exactly one owner", async () => {
    const fixture = await createListenFixture();
    const contactId = await createContact(fixture.workspaceId);
    const [link] = await db()
      .insert(catalogLink)
      .values({ workspaceId: fixture.workspaceId, contactId })
      .returning({ id: catalogLink.id });
    if (!link) throw new Error("no catalog link");

    await expectPgError(
      db().insert(downloadMark).values({
        workspaceId: fixture.workspaceId,
        trackId: fixture.trackId,
        mark: MARK,
      }),
      PG_CHECK_VIOLATION,
    );
    await expectPgError(
      db().insert(downloadMark).values({
        workspaceId: fixture.workspaceId,
        listenLinkId: fixture.linkId,
        catalogLinkId: link.id,
        trackId: fixture.trackId,
        mark: MARK,
      }),
      PG_CHECK_VIOLATION,
    );
    await db().insert(downloadMark).values({
      workspaceId: fixture.workspaceId,
      catalogLinkId: link.id,
      trackId: fixture.trackId,
      mark: MARK,
    });
  });

  it("keeps the token hash and its encrypted copy together", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContact(workspaceId);
    await expectPgError(
      db()
        .insert(catalogLink)
        .values({ workspaceId, contactId, tokenHash: "x".repeat(43) }),
      PG_CHECK_VIOLATION,
    );
  });

  it("goes with the contact when the contact is erased", async () => {
    const workspaceId = await createWorkspace();
    const contactId = await createContact(workspaceId);
    await createTrack(workspaceId);
    await db().insert(catalogLink).values({ workspaceId, contactId });
    await db().delete(contact).where(eq(contact.id, contactId));
    const rows = await db()
      .select({ id: catalogLink.id })
      .from(catalogLink)
      .where(eq(catalogLink.workspaceId, workspaceId));
    expect(rows).toEqual([]);
  });
});
