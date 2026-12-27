import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { auditLog, contact, user } from "@/server/db/schema";
import { parseCsv } from "@/server/domain/csv";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { contactCsvHeaders } from "@/server/domain/contacts/csv-export";
import {
  countContactsForExport,
  createContact,
  eraseContact,
  setContactArchived,
} from "@/server/repositories/contacts";
import { markContactOptedOut } from "@/server/services/suppression";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const { findMember } = vi.hoisted(() => ({ findMember: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ findMember }));
const { GET } = await import("./route");

async function signIn(workspaceId: string): Promise<string> {
  const [row] = await db()
    .insert(user)
    .values({ name: "Robin Example", email: `export-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!row) throw new Error("no user");
  findMember.mockResolvedValue({ user: { id: row.id }, membership: { workspaceId } });
  return row.id;
}

async function create(workspaceId: string, fields: Record<string, unknown>): Promise<string> {
  const parsed = parseContactInput(fields);
  if (!parsed.ok) throw new Error(`invalid fixture: ${JSON.stringify(parsed.errors)}`);
  const result = await createContact(workspaceId, parsed.contact);
  if (!result.ok) throw new Error(`create failed: ${result.error}`);
  return result.id;
}

async function download(search = ""): Promise<{ response: Response; rows: string[][] }> {
  const response = await GET(new Request(`http://localhost/api/contacts/export${search}`));
  const parsed = parseCsv(await response.text(), { maxRecords: 100 });
  if (!parsed.ok) throw new Error(parsed.error.code);
  return { response, rows: parsed.records.map((record) => record.cells) };
}

const column = (row: string[] | undefined, header: string) =>
  row?.[contactCsvHeaders.indexOf(header)];

describe("GET /api/contacts/export", () => {
  it("refuses a visitor who is not signed in", async () => {
    findMember.mockResolvedValue(null);
    const response = await GET(new Request("http://localhost/api/contacts/export"));
    expect(response.status).toBe(401);
  });

  it("downloads only the workspace's own contacts, as the filters narrow them", async () => {
    const workspaceId = await createWorkspace();
    const userId = await signIn(workspaceId);
    await create(workspaceId, {
      name: "Ada Example",
      email: "ada@example.com",
      role: "label",
      tags: "Techno, radio",
      tier: "A",
    });
    const zoe = await create(workspaceId, {
      name: "Zoe Example",
      email: "zoe@example.com",
      tags: "house",
      doNotContact: "yes",
    });
    const archived = await create(workspaceId, { name: "Old Example", email: "old@example.com" });
    await setContactArchived(workspaceId, archived, true);
    const erased = await create(workspaceId, { name: "Gone Example", email: "gone@example.com" });
    await eraseContact(workspaceId, erased, userId);
    await db().insert(contact).values({
      workspaceId,
      name: "Sample Example",
      email: "sample@example.com",
      emailNormalized: "sample@example.com",
      isSample: true,
    });
    const other = await createWorkspace();
    await create(other, { name: "Elsewhere Example", email: "else@example.com", tags: "techno" });

    const all = await download();
    expect(all.response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(all.response.headers.get("Content-Disposition")).toMatch(/^attachment; filename=/);
    expect(all.rows[0]).toEqual(contactCsvHeaders);
    expect(all.rows.slice(1).map((row) => row[0])).toEqual(["Ada Example", "Zoe Example"]);
    expect(column(all.rows[1], "Lists")).toBe("techno, radio");
    expect(column(all.rows[1], "Priority")).toBe("A");
    expect(column(all.rows[2], "Do not contact")).toBe("yes");
    expect(await countContactsForExport(workspaceId, { archived: false })).toBe(2);

    expect((await download("?tag=house")).rows.slice(1).map((row) => row[0])).toEqual([
      "Zoe Example",
    ]);
    expect((await download("?role=label&q=ada")).rows.slice(1).map((row) => row[0])).toEqual([
      "Ada Example",
    ]);
    expect((await download("?archived=1")).rows.slice(1).map((row) => row[0])).toEqual([
      "Old Example",
    ]);
    expect((await download("?tag=nobody")).rows).toEqual([[...contactCsvHeaders]]);

    // Opted out is a status the file reports, whatever the artist's own flag says.
    await markContactOptedOut(workspaceId, zoe, userId);
    const after = await download("?tag=house");
    expect(column(after.rows[1], "Opted out")).toBe("yes");
    expect(column((await download()).rows[1], "Opted out")).toBe("no");
  });

  it("writes an audit entry with counts only, never who was in the file", async () => {
    const workspaceId = await createWorkspace();
    const userId = await signIn(workspaceId);
    await create(workspaceId, { name: "Ada Example", email: "ada@example.com", tags: "radio" });

    await download("?tag=radio");
    const entries = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.workspaceId, workspaceId), eq(auditLog.action, "contacts.exported")));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorKind: "user",
      actorUserId: userId,
      entityId: null,
      meta: { contacts: 1, filtered: true, archived: false },
    });
    expect(JSON.stringify(entries[0]?.meta)).not.toMatch(/ada|radio/i);
  });
});
