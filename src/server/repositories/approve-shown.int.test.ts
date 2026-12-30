import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  createChannelAccount,
  createPlayableTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { wordsPrint } from "@/server/crypto/message-words";
import { db } from "@/server/db/client";
import { contact, message, user } from "@/server/db/schema";
import {
  addRecipients,
  approveShownMessages,
  createCampaign,
  listCampaignRecipients,
  saveCampaignTemplate,
  saveMessageText,
} from "./campaigns";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const SHARED = { subject: "{{track}}", body: "Hi {{first_name}}\n{{listen_link}}" };

/** A campaign with a draft for Ana, Ben and Cleo, and what Review shows of them. */
async function setup() {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  const created = await createCampaign(
    workspaceId,
    {
      name: "Night Drive promo",
      trackId: await createPlayableTrack(workspaceId),
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    owner.id,
  );
  if (!created.ok) throw new Error(created.field);
  const campaignId = created.id;
  const people = await db()
    .insert(contact)
    .values(
      ["Ana", "Ben", "Cleo"].map((name) => {
        const email = `${name.toLowerCase()}-${randomUUID()}@example.com`;
        return { workspaceId, name: `${name} Example`, email, emailNormalized: email };
      }),
    )
    .returning({ id: contact.id });
  await addRecipients(
    workspaceId,
    campaignId,
    people.map(({ id }) => id),
    owner.id,
  );
  const share = (body: string) =>
    saveCampaignTemplate(workspaceId, campaignId, { ...SHARED, body });
  await share(SHARED.body);

  const review = async () =>
    (await listCampaignRecipients(workspaceId, campaignId)).map((row) => ({
      messageId: row.messageId,
      words: wordsPrint(row),
      first: row.name.split(" ")[0] ?? "",
      state: row.state,
    }));
  const idOf = async (first: string) =>
    (await review()).find((row) => row.first === first)?.messageId ?? "";
  const states = async () =>
    Object.fromEntries((await review()).map((row) => [row.first, row.state]));
  const approve = (shown: readonly { messageId: string; words: string }[]) =>
    approveShownMessages(workspaceId, campaignId, shown, owner.id);
  return { workspaceId, share, review, idOf, states, approve };
}

describe("approving what Review showed", () => {
  it("approves the messages that still say it", async () => {
    const { review, states, approve } = await setup();
    expect(await approve(await review())).toEqual({ approved: 3, changed: [] });
    expect(await states()).toEqual({ Ana: "queued", Ben: "queued", Cleo: "queued" });
  });

  it("keeps a message whose text changed since as a draft, until it was shown", async () => {
    const { workspaceId, review, idOf, states, approve } = await setup();
    const shown = await review();
    const ben = await idOf("Ben");
    await saveMessageText(workspaceId, ben, { subject: "For Ben", body: "Ben\n{{listen_link}}" });

    expect(await approve(shown)).toEqual({ approved: 2, changed: [ben] });
    expect(await states()).toEqual({ Ana: "queued", Ben: "draft", Cleo: "queued" });
    expect(await approve((await review()).filter((row) => row.messageId === ben))).toEqual({
      approved: 1,
      changed: [],
    });
  });

  it("approves none after a new shared message", async () => {
    const { share, review, states, approve } = await setup();
    const shown = await review();
    await share("Hey {{first_name}}\n{{listen_link}}");
    const result = await approve(shown);
    expect(result.approved).toBe(0);
    expect(result.changed.toSorted()).toEqual(shown.map((row) => row.messageId).toSorted());
    expect(await states()).toEqual({ Ana: "draft", Ben: "draft", Cleo: "draft" });
  });

  it("keeps one that goes to another address now", async () => {
    const { review, idOf, states, approve } = await setup();
    const shown = await review();
    const cleo = await idOf("Cleo");
    await db().update(message).set({ toAddress: "cleo@example.org" }).where(eq(message.id, cleo));
    expect(await approve(shown)).toEqual({ approved: 2, changed: [cleo] });
    expect(await states()).toMatchObject({ Cleo: "draft" });
  });

  it("knows the words of a text that was just saved", async () => {
    const { workspaceId, idOf, approve } = await setup();
    const ana = await idOf("Ana");
    const saved = await saveMessageText(workspaceId, ana, {
      subject: "For {{first_name}}",
      body: "{{first_name}}, this one is yours\n{{listen_link}}",
    });
    if (!saved.ok) throw new Error(saved.error);
    const [row] = await db()
      .select({ toAddress: message.toAddress })
      .from(message)
      .where(eq(message.id, ana));
    const words = (toAddress: string | null) => wordsPrint({ ...saved.text, toAddress });
    // Moved to another address in the meantime: the page showed the old one.
    expect(await approve([{ messageId: ana, words: words("old@example.com") }])).toEqual({
      approved: 0,
      changed: [ana],
    });
    expect(await approve([{ messageId: ana, words: words(row?.toAddress ?? null) }])).toEqual({
      approved: 1,
      changed: [],
    });
  });

  it("does not reach a campaign of another workspace", async () => {
    const mine = await setup();
    const theirs = await setup();
    expect(await mine.approve(await theirs.review())).toEqual({ approved: 0, changed: [] });
    expect(await theirs.states()).toMatchObject({ Ana: "draft" });
  });
});
