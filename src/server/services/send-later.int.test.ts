import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { countQueries } from "@tests/integration/count-queries";
import {
  createChannelAccount,
  createPlayableTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import type { OutgoingMessage, SendOutcome } from "@/server/channels/types";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import { campaign, channelAccount, message, user, workspaceMember } from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import {
  addRecipients,
  approveMessages,
  cancelMessage,
  createCampaign,
  listCampaignRecipients,
  reopenMessage,
  saveCampaignTemplate,
  setSendDelay,
} from "@/server/repositories/campaigns";
import { createContact } from "@/server/repositories/contacts";
import { getAccountQueue, listAccountsWithWork } from "@/server/repositories/sending";
import { estimateDeliveryTimes } from "./delivery-times";
import { sendNextEmail, type SendingDeps } from "./sending";

// Fictional people and example.com addresses only (CLAUDE.md §9). No mail
// server: a fake adapter records what would have gone out.

const NOW = new Date("2026-12-15T05:00:00.000Z");
const TEMPLATE = {
  subject: "New track for {{first_name}}: {{track}}",
  body: "Hi {{first_name}},\n\n{{track}}\n{{listen_link}}\n\n{{artist}}",
};

type Person = { name: string; soundcloudOnly?: boolean };

async function setup(people: Person[]) {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  await saveArtistProfile(workspaceId, {
    displayName: "Nova Lights",
    bio: undefined,
    signature: undefined,
    links: {},
  });
  const trackId = await createPlayableTrack(workspaceId);
  const accountId = await createChannelAccount(
    workspaceId,
    encrypt("credentials", JSON.stringify({ smtpPassword: "fixture-password" })),
  );
  const created = await createCampaign(
    workspaceId,
    {
      name: "Night Drive promo",
      trackId: trackId,
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    owner.id,
  );
  if (!created.ok) throw new Error(created.field);
  const contactIds: string[] = [];
  for (const person of people) {
    const first = person.name.split(" ")[0]?.toLowerCase() ?? "x";
    const parsed = parseContactInput({
      name: person.name,
      ...(person.soundcloudOnly
        ? { soundcloudUrl: `https://soundcloud.com/${first}-example` }
        : { email: `${first}-${randomUUID()}@example.com` }),
    });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    const saved = await createContact(workspaceId, parsed.contact);
    if (!saved.ok) throw new Error(saved.error);
    contactIds.push(saved.id);
  }
  await addRecipients(workspaceId, created.id, contactIds, owner.id);
  await saveCampaignTemplate(workspaceId, created.id, TEMPLATE);
  return { workspaceId, accountId, campaignId: created.id, userId: owner.id };
}

function fakeDeps(start: Date) {
  const sent: OutgoingMessage[] = [];
  let clock = start.getTime();
  const deps: SendingDeps = {
    now: () => new Date(clock),
    random: () => 0,
    appUrl: "https://linktrack.example.com",
    adapterFor: () => ({
      channel: "email",
      mode: "automatic",
      send: async (outgoing): Promise<SendOutcome> => {
        sent.push(outgoing);
        return { kind: "sent", providerMessageId: `<${outgoing.messageId}@example.com>` };
      },
    }),
  };
  return { deps, sent, setClock: (at: Date) => (clock = at.getTime()) };
}

async function byName(workspaceId: string, campaignId: string) {
  const recipients = await listCampaignRecipients(workspaceId, campaignId);
  return new Map(recipients.map((recipient) => [recipient.name, recipient]));
}

describe("send later", () => {
  const HOUR = 3_600_000;
  const after = (ms: number) => new Date(NOW.getTime() + ms);
  const idOf = async (workspaceId: string, campaignId: string, name: string) => {
    const person = (await byName(workspaceId, campaignId)).get(name);
    if (!person) throw new Error(`no ${name}`);
    return person.messageId;
  };

  it("holds an approved email until its delay is over, and only that one", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup([
      { name: "Mara Example" },
      { name: "Ines Example" },
    ]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    const ines = await idOf(workspaceId, campaignId, "Ines Example");
    // Set long before the approval: the delay starts there, not here.
    expect(await setSendDelay(workspaceId, campaignId, [mara], 180, after(-9 * HOUR))).toBe(1);
    expect((await byName(workspaceId, campaignId)).get("Mara Example")).toMatchObject({
      state: "draft",
      sendAfter: null,
      sendDelayMinutes: 180,
    });
    const recipients = await listCampaignRecipients(workspaceId, campaignId);
    const estimate = await estimateDeliveryTimes({
      workspaceId,
      channelAccountId: accountId,
      recipients,
      now: NOW,
    });
    expect(estimate.get(mara)).toEqual(after(3 * HOUR));
    expect(estimate.get(ines)).toEqual(NOW);

    await approveMessages(workspaceId, campaignId, null, userId, { now: NOW });
    const people = await byName(workspaceId, campaignId);
    expect(people.get("Mara Example")).toMatchObject({
      state: "queued",
      sendAfter: after(3 * HOUR),
    });
    expect(people.get("Ines Example")).toMatchObject({ state: "queued", sendAfter: null });

    const { deps, sent, setClock } = fakeDeps(NOW);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    setClock(after(3 * HOUR - 1000));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    setClock(after(3 * HOUR));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(sent.map((outgoing) => outgoing.messageId)).toEqual([ines, mara]);
    // Gone is gone.
    expect(await setSendDelay(workspaceId, campaignId, [mara, ines], 60)).toBe(0);
  });

  it("counts from now for an email that waits, and lets it go without a delay", async () => {
    const { workspaceId, campaignId, userId } = await setup([{ name: "Mara Example" }]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    await approveMessages(workspaceId, campaignId, null, userId, { now: NOW });
    const sendAfter = async () =>
      (await byName(workspaceId, campaignId)).get("Mara Example")?.sendAfter;

    expect(await setSendDelay(workspaceId, campaignId, [mara], 60, after(HOUR))).toBe(1);
    expect(await sendAfter()).toEqual(after(2 * HOUR));
    expect(await setSendDelay(workspaceId, campaignId, [mara], null, NOW)).toBe(1);
    expect(await sendAfter()).toBeNull();
  });

  // Until 2026-12-29 an approved email could wait for the person's morning.
  it("keeps the morning an email was approved for, and never sends it earlier", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup([
      { name: "Mara Example" },
      { name: "Ines Example" },
    ]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    const ines = await idOf(workspaceId, campaignId, "Ines Example");
    await approveMessages(workspaceId, campaignId, null, userId, { now: NOW });
    const morning = after(3 * HOUR);
    await db().update(campaign).set({ deliverInMorning: true }).where(eq(campaign.id, campaignId));
    await db().update(message).set({ sendAfter: morning }).where(eq(message.id, mara));

    // Somebody else's delay does not touch it.
    expect(await setSendDelay(workspaceId, campaignId, [ines], 60, NOW)).toBe(1);
    expect((await byName(workspaceId, campaignId)).get("Mara Example")?.sendAfter).toEqual(morning);

    const { deps, sent, setClock } = fakeDeps(after(HOUR));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    const early = new Date(morning.getTime() - 1000);
    setClock(early);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    expect(await listAccountsWithWork(early)).not.toContainEqual({ workspaceId, accountId });
    setClock(morning);
    expect(await listAccountsWithWork(morning)).toContainEqual({ workspaceId, accountId });
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(sent.map((outgoing) => outgoing.messageId)).toEqual([ines, mara]);
  });

  it("still keeps the pace once the time has come, and reports the queue", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup([{ name: "Mara Example" }]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    await setSendDelay(workspaceId, campaignId, [mara], 60);
    await approveMessages(workspaceId, campaignId, null, userId, { now: NOW });
    const queue = await getAccountQueue(workspaceId, accountId, NOW);
    expect(queue?.queued).toEqual([{ id: mara, dueAt: after(HOUR) }]);
    expect(queue?.recentSends).toEqual([]);
    expect(queue?.settings).toMatchObject({ dailyCap: expect.any(Number) });

    // Another email just went out from the account: the next pace slot is later.
    const paceUntil = new Date(after(HOUR).getTime() + 90_000);
    await db()
      .update(channelAccount)
      .set({ nextSendAt: paceUntil })
      .where(eq(channelAccount.id, accountId));
    const { deps } = fakeDeps(after(HOUR));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({
      kind: "wait",
      at: paceUntil,
    });
  });

  it("keeps the delay when the message goes back to draft, and starts it again", async () => {
    const { workspaceId, campaignId, userId } = await setup([{ name: "Mara Example" }]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    await setSendDelay(workspaceId, campaignId, [mara], 60);
    await approveMessages(workspaceId, campaignId, null, userId, { now: NOW });
    await cancelMessage(workspaceId, mara, userId);
    await reopenMessage(workspaceId, mara, userId);
    expect((await byName(workspaceId, campaignId)).get("Mara Example")).toMatchObject({
      sendAfter: null,
      sendDelayMinutes: 60,
    });
    await approveMessages(workspaceId, campaignId, [mara], userId, { now: after(5 * HOUR) });
    expect((await byName(workspaceId, campaignId)).get("Mara Example")?.sendAfter).toEqual(
      after(6 * HOUR),
    );
  });

  it("leaves alone what is sent by hand, archived or of another workspace", async () => {
    const { workspaceId, campaignId } = await setup([
      { name: "Mara Example" },
      { name: "Theo Example", soundcloudOnly: true },
    ]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    const theo = await idOf(workspaceId, campaignId, "Theo Example");
    expect(await setSendDelay(workspaceId, campaignId, [theo], 60)).toBe(0);
    expect(await setSendDelay(await createWorkspace(), campaignId, [mara], 60)).toBe(0);
    const other = await setup([{ name: "Ines Example" }]);
    expect(await setSendDelay(workspaceId, other.campaignId, [mara], 60)).toBe(0);
    await db().update(campaign).set({ archivedAt: new Date() }).where(eq(campaign.id, campaignId));
    expect(await setSendDelay(workspaceId, campaignId, [mara, theo], 60)).toBe(0);
  });

  it("takes as many trips to the database for many people as for a few", async () => {
    const people = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ name: `Person${index} Example` }));
    const trips = async (count: number) => {
      const { workspaceId, campaignId, userId } = await setup(people(count));
      const ids = (await listCampaignRecipients(workspaceId, campaignId)).map(
        (recipient) => recipient.messageId,
      );
      await approveMessages(workspaceId, campaignId, null, userId);
      return countQueries(async () => {
        expect(await setSendDelay(workspaceId, campaignId, ids, 60)).toBe(count);
      });
    };
    expect(await trips(40)).toBe(await trips(2));
  });
});
