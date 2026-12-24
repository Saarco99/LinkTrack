import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import {
  createContactWith,
  createDeliveredRecipient,
  createUser,
  newIdentifiers,
} from "@tests/integration/opt-out-fixtures";
import { eraseContact } from "@/server/repositories/contacts";
import { mergeContacts } from "@/server/services/contact-merge";
import { db, getPool } from "./client";
import { campaignRecipient, message } from "./schema";

// Merges from before 0055 did not say whose entry they left behind. The
// migration only reads and links rows, so it can run again on ones made here.
const MIGRATIONS = path.resolve("src/server/db/migrations");
const file = readdirSync(MIGRATIONS).find((name) => name.endsWith("_older_merges.sql"));
if (!file) throw new Error("migration not found");
const migration = readFileSync(path.join(MIGRATIONS, file), "utf8");
const migrate = () => getPool().query(migration);

let workspaceId: string;
let userId: string;
beforeEach(async () => {
  workspaceId = await createWorkspace();
  userId = await createUser();
});

const person = () => createContactWith(workspaceId, { email: newIdentifiers().email });

/** A sent email in this campaign, or in one of its own. */
async function sentTo(contactId: string, campaignId?: string) {
  const { recipientId } = await createDeliveredRecipient(workspaceId, contactId, {
    toAddress: newIdentifiers().email,
  });
  if (campaignId) {
    await db()
      .update(campaignRecipient)
      .set({ campaignId })
      .where(eq(campaignRecipient.id, recipientId));
  }
  const [row] = await db()
    .select({ campaignId: campaignRecipient.campaignId })
    .from(campaignRecipient)
    .where(eq(campaignRecipient.id, recipientId));
  return { recipientId, campaignId: row?.campaignId ?? "" };
}

/** Merges as LinkTrack did before 0055: the entries left behind name nobody. */
async function oldMerge(keepId: string, otherId: string) {
  expect(await mergeContacts(workspaceId, keepId, otherId, userId)).toMatchObject({ ok: true });
  await getPool().query(
    "update campaign_recipient set merged_contact_id = null where workspace_id = $1",
    [workspaceId],
  );
}

/** Two contacts of one person, both in `campaigns` campaigns, merged long ago. */
async function mergedInCampaigns(campaigns = 1) {
  const keepId = await person();
  const otherId = await person();
  const kept: string[] = [];
  const behind: string[] = [];
  for (let count = 0; count < campaigns; count += 1) {
    const own = await sentTo(keepId);
    kept.push(own.recipientId);
    behind.push((await sentTo(otherId, own.campaignId)).recipientId);
  }
  await oldMerge(keepId, otherId);
  return { keepId, kept, behind };
}

async function entry(recipientId: string) {
  const [row] = await db()
    .select({
      mergedContactId: campaignRecipient.mergedContactId,
      name: campaignRecipient.displayNameSnapshot,
      toAddress: message.toAddress,
      body: message.body,
    })
    .from(campaignRecipient)
    .innerJoin(message, eq(message.campaignRecipientId, campaignRecipient.id))
    .where(eq(campaignRecipient.id, recipientId));
  return row;
}

/** Another merge, begun just as this entry was let go. */
const noteMergeAt = (recipientId: string | undefined, workspace: string, keptId: string) =>
  getPool().query(
    `insert into audit_log (workspace_id, actor_kind, action, entity, entity_id, meta, created_at)
     select $2, 'user', 'contact.merged', 'contact', $3,
       '{"mergedContactId": "gone", "unlinkedRecipients": 1}', updated_at
     from campaign_recipient where id = $1`,
    [recipientId, workspace, keptId],
  );
const ownerOf = async (recipientId = "") => (await entry(recipientId))?.mergedContactId;

describe("entries that merges left behind before 0055", () => {
  it("go with the person when they are deleted", async () => {
    const { keepId, behind } = await mergedInCampaigns(2);
    await migrate();
    for (const id of behind) expect(await ownerOf(id)).toBe(keepId);

    expect(await eraseContact(workspaceId, keepId, userId)).toBe(true);
    for (const id of behind) {
      expect(await entry(id)).toEqual({
        mergedContactId: null,
        name: null,
        toAddress: null,
        body: null,
      });
    }
  });

  it("are told apart when several people were merged one after another", async () => {
    const merges = [
      await mergedInCampaigns(),
      await mergedInCampaigns(2),
      await mergedInCampaigns(),
    ];
    await migrate();
    for (const { keepId, behind } of merges) {
      for (const id of behind) expect(await ownerOf(id)).toBe(keepId);
    }
  });

  it("follow the person through later merges", async () => {
    const { keepId, behind } = await mergedInCampaigns();
    const finalId = await person();
    await oldMerge(finalId, keepId);
    await migrate();
    expect(await ownerOf(behind[0])).toBe(finalId);
  });

  it("are found although someone else was deleted at that moment", async () => {
    const { keepId, behind } = await mergedInCampaigns();
    const { recipientId } = await sentTo(await person());
    await getPool().query(
      `update campaign_recipient set contact_id = null, display_name_snapshot = null,
         updated_at = (select updated_at from campaign_recipient where id = $2)
       where id = $1`,
      [recipientId, behind[0]],
    );
    await migrate();
    expect(await ownerOf(behind[0])).toBe(keepId);
    expect(await ownerOf(recipientId)).toBeNull();
  });

  it("are found whatever another artist merged at that moment", async () => {
    const { keepId, behind } = await mergedInCampaigns();
    await noteMergeAt(behind[0], await createWorkspace(), await person());
    await migrate();
    expect(await ownerOf(behind[0])).toBe(keepId);
  });
});

const sql = (text: string, values: unknown[]) => getPool().query(text, values);

/** Moves a merge, with what it left behind, to this many minutes after noon. */
async function moveTo(merge: { keepId: string; behind: string[] }, minutes: number) {
  const at = `timestamptz '2026-12-01 12:00Z' + $2 * interval '1 minute'`;
  await sql(
    `update audit_log set created_at = ${at}
     where action = 'contact.merged' and entity_id = $1`,
    [merge.keepId, minutes],
  );
  await sql(
    `update campaign_recipient set updated_at = ${at} + interval '1 second' where id = any($1)`,
    [merge.behind, minutes],
  );
}

describe("entries that nothing certain is known about stay as they are", () => {
  it.each([
    { minutes: 9, trusted: false },
    { minutes: 11, trusted: true },
  ])("$minutes minutes after a merge whose count is off", async ({ minutes, trusted }) => {
    const [off, next] = [await mergedInCampaigns(), await mergedInCampaigns()];
    await moveTo(off, 0);
    await moveTo(next, minutes);
    await sql("delete from campaign_recipient where id = $1", off.behind);
    await migrate();
    expect(await ownerOf(next.behind[0])).toBe(trusted ? next.keepId : null);
  });

  it("when two merges began at the same moment and one entry is gone", async () => {
    const [one, two] = [await mergedInCampaigns(), await mergedInCampaigns()];
    await moveTo(one, 0);
    await moveTo(two, 0);
    await sql("delete from campaign_recipient where id = $1", two.behind);
    await migrate();
    expect(await ownerOf(one.behind[0])).toBeNull();
  });

  it("when a newer merge has said whose the entry is", async () => {
    const { behind } = await mergedInCampaigns();
    const ownerId = await person();
    await sql("update campaign_recipient set merged_contact_id = $2 where id = $1", [
      behind[0],
      ownerId,
    ]);
    await migrate();
    expect(await ownerOf(behind[0])).toBe(ownerId);
  });

  it("when the log says someone was merged into themselves", async () => {
    const { keepId, behind } = await mergedInCampaigns();
    await sql(
      `update audit_log set meta = jsonb_set(meta, '{mergedContactId}', to_jsonb($1::text))
       where action = 'contact.merged' and entity_id = $1`,
      [keepId],
    );
    // Would follow that merge for ever if it were followed twice.
    const client = await getPool().connect();
    try {
      await client.query("begin; set local statement_timeout = '3s'");
      await client.query(migration);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
    expect(await ownerOf(behind[0])).toBe(keepId);
  });

  it("when the entry was changed after the merge", async () => {
    const { behind } = await mergedInCampaigns();
    await sql(
      "update campaign_recipient set updated_at = updated_at + interval '1 day' where id = $1",
      behind,
    );
    await migrate();
    expect(await ownerOf(behind[0])).toBeNull();
  });

  it("when the merge left more entries than are found", async () => {
    const { behind } = await mergedInCampaigns(2);
    await sql("delete from campaign_recipient where id = $1", [behind[1]]);
    await migrate();
    expect(await ownerOf(behind[0])).toBeNull();
  });

  it("when another merge began before the entry was let go", async () => {
    const { behind } = await mergedInCampaigns();
    await noteMergeAt(behind[0], workspaceId, await person());
    await migrate();
    expect(await ownerOf(behind[0])).toBeNull();
  });

  it("when merges overlapped and one entry is gone, which moves the count along", async () => {
    // Each entry was let go just after the next merge began, 20 seconds later.
    const merges = [];
    for (let second = 0; second <= 40; second += 20) {
      const merge = await mergedInCampaigns();
      merges.push(merge);
      await sql(
        `update audit_log set created_at = timestamptz '2026-12-01 12:00Z' + $2 * interval '1 second'
         where workspace_id = $3 and action = 'contact.merged' and entity_id = $1`,
        [merge.keepId, second, workspaceId],
      );
      await sql(
        `update campaign_recipient
         set updated_at = timestamptz '2026-12-01 12:00Z' + $2 * interval '1 second'
         where id = $1`,
        [merge.behind[0], second + 21],
      );
    }
    const [first, second, third] = merges;
    // Everyone is in every campaign, so only the order of the merges can tell.
    for (const { campaignId } of await db()
      .select({ campaignId: campaignRecipient.campaignId })
      .from(campaignRecipient)
      .where(inArray(campaignRecipient.id, [first?.kept[0] ?? "", second?.kept[0] ?? ""]))) {
      for (const merge of merges) {
        const contactId = merge.keepId;
        await sql(
          `insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel)
           values ($1, $2, $3, 'email') on conflict do nothing`,
          [workspaceId, campaignId, contactId],
        );
      }
    }
    await sql("delete from campaign_recipient where id = $1", [third?.behind[0]]);
    await migrate();
    expect(await ownerOf(first?.behind[0])).toBeNull();
    expect(await ownerOf(second?.behind[0])).toBeNull();
  });

  it.each(["many", 1.5, null, { a: 1 }, 1e12])(
    "when the log gives %j as the number of entries",
    async (unlinkedRecipients) => {
      const { behind } = await mergedInCampaigns();
      await sql(
        `update audit_log set meta = jsonb_set(meta, '{unlinkedRecipients}', $2::jsonb)
         where workspace_id = $1 and action = 'contact.merged'`,
        [workspaceId, JSON.stringify(unlinkedRecipients)],
      );
      await migrate();
      expect(await ownerOf(behind[0])).toBeNull();
    },
  );

  it("when the person is no longer in that campaign", async () => {
    const { kept, behind } = await mergedInCampaigns();
    await sql("delete from campaign_recipient where id = $1", kept);
    await migrate();
    expect(await ownerOf(behind[0])).toBeNull();
  });

  it("when the person was deleted since", async () => {
    const { keepId, behind } = await mergedInCampaigns();
    expect(await eraseContact(workspaceId, keepId, userId)).toBe(true);
    await migrate();
    expect(await entry(behind[0] ?? "")).toMatchObject({ mergedContactId: null, name: "Avery" });
  });
});
