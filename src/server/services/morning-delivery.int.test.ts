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
import { deliverySpread, planDelivery } from "@/server/domain/morning-delivery";
import { saveArtistProfile } from "@/server/repositories/artist-profile";
import {
  addRecipients,
  approveMessages,
  cancelMessage,
  createCampaign,
  getCampaign,
  listCampaignRecipients,
  reopenMessage,
  saveCampaignTemplate,
  setDeliverInMorning,
  setSendDelay,
} from "@/server/repositories/campaigns";
import { createContact } from "@/server/repositories/contacts";
import { getAccountQueue, listAccountsWithWork } from "@/server/repositories/sending";
import { estimateDeliveryTimes } from "./delivery-times";
import { sendNextEmail, type SendingDeps } from "./sending";

// Fictional people and example.com addresses only (CLAUDE.md §9). No mail
// server: a fake adapter records what would have gone out.

// Tuesday 15 December 2026, 06:00 in Berlin (UTC+1): before the morning window.
const BERLIN_DAWN = new Date("2026-12-15T05:00:00.000Z");
const TEMPLATE = {
  subject: "New track for {{first_name}}: {{track}}",
  body: "Hi {{first_name}},\n\n{{track}}\n{{listen_link}}\n\n{{artist}}",
};

type Person = { name: string; timezone?: string; soundcloudOnly?: boolean };

async function setup(people: Person[], options: { morning?: boolean } = {}) {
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
  if (options.morning ?? true) await setDeliverInMorning(workspaceId, created.id, true);
  const contactIds: string[] = [];
  for (const person of people) {
    const first = person.name.split(" ")[0]?.toLowerCase() ?? "x";
    const parsed = parseContactInput({
      name: person.name,
      ...(person.soundcloudOnly
        ? { soundcloudUrl: `https://soundcloud.com/${first}-example` }
        : { email: `${first}-${randomUUID()}@example.com` }),
      ...(person.timezone ? { timezone: person.timezone } : {}),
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

function expectedSlot(messageId: string, timeZone: string, now: Date = BERLIN_DAWN): Date {
  const plan = planDelivery({
    now,
    channel: "email",
    deliverInMorning: true,
    delayMinutes: null,
    timeZone,
    spread: deliverySpread(messageId),
  });
  if (plan.kind !== "morning") throw new Error(plan.kind);
  return plan.at;
}

describe("send in their morning", () => {
  it("is off for a new campaign until the artist ticks it", async () => {
    const { workspaceId, campaignId, userId } = await setup(
      [{ name: "Mara Example", timezone: "Europe/Berlin" }],
      { morning: false },
    );
    expect((await getCampaign(workspaceId, campaignId))?.deliverInMorning).toBe(false);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    expect((await byName(workspaceId, campaignId)).get("Mara Example")?.sendAfter).toBeNull();
  });

  it("gives an approved email its morning slot only when the time zone is known", async () => {
    const { workspaceId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "Europe/Berlin" },
      { name: "Ines Example" },
      { name: "Theo Example", timezone: "Europe/Berlin", soundcloudOnly: true },
    ]);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });

    const people = await byName(workspaceId, campaignId);
    const mara = people.get("Mara Example");
    expect(mara?.state).toBe("queued");
    expect(mara?.sendAfter).toEqual(expectedSlot(mara?.messageId ?? "", "Europe/Berlin"));
    // Between 09:00 and 11:00 in Berlin.
    expect(mara?.sendAfter?.getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-15T08:00:00Z"));
    expect(mara?.sendAfter?.getTime()).toBeLessThan(Date.parse("2026-12-15T10:00:00Z"));
    // Unknown time zone: as today, as soon as the pace allows.
    expect(people.get("Ines Example")).toMatchObject({ state: "queued", sendAfter: null });
    // Sent by hand: the artist picks the moment.
    expect(people.get("Theo Example")).toMatchObject({
      state: "awaiting_manual",
      sendAfter: null,
    });
  });

  it("does nothing when the artist turned the switch off before approving", async () => {
    const { workspaceId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "Europe/Berlin" },
    ]);
    expect(await setDeliverInMorning(workspaceId, campaignId, false)).toBe(true);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    const mara = (await byName(workspaceId, campaignId)).get("Mara Example");
    expect(mara).toMatchObject({ state: "queued", sendAfter: null });
  });

  it("holds the email until its slot, while an email without one goes first", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "Europe/Berlin" },
      { name: "Ines Example" },
    ]);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    const people = await byName(workspaceId, campaignId);
    const slot = people.get("Mara Example")?.sendAfter;
    if (!slot) throw new Error("no slot");

    const { deps, sent, setClock } = fakeDeps(BERLIN_DAWN);
    // Ines has no time zone: she is due now, Mara is not.
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(sent.map((outgoing) => outgoing.messageId)).toEqual([
      people.get("Ines Example")?.messageId,
    ]);

    // Past the pace gap, but before the slot: nothing is due, so the job
    // stops and the sweep leaves the account alone until the slot.
    const beforeSlot = new Date(slot.getTime() - 1000);
    setClock(beforeSlot);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    expect(await listAccountsWithWork(beforeSlot)).not.toContainEqual({ workspaceId, accountId });

    setClock(slot);
    expect(await listAccountsWithWork(slot)).toContainEqual({ workspaceId, accountId });
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(sent.map((outgoing) => outgoing.messageId)).toEqual([
      people.get("Ines Example")?.messageId,
      people.get("Mara Example")?.messageId,
    ]);
  });

  it("still keeps the pace once the slot has come", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "Europe/Berlin" },
    ]);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    const mara = (await byName(workspaceId, campaignId)).get("Mara Example");
    const slot = mara?.sendAfter;
    if (!slot) throw new Error("no slot");
    // Another email just went out from the account: the next pace slot is later.
    const paceUntil = new Date(slot.getTime() + 90_000);
    await db()
      .update(channelAccount)
      .set({ nextSendAt: paceUntil })
      .where(eq(channelAccount.id, accountId));

    const { deps } = fakeDeps(slot);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({
      kind: "wait",
      at: paceUntil,
    });
  });

  it("reports the queue for the estimate on the review step", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "Europe/Berlin" },
    ]);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    const mara = (await byName(workspaceId, campaignId)).get("Mara Example");
    const queue = await getAccountQueue(workspaceId, accountId, BERLIN_DAWN);
    expect(queue?.queued).toEqual([{ id: mara?.messageId, dueAt: mara?.sendAfter }]);
    expect(queue?.recentSends).toEqual([]);
    expect(queue?.settings).toMatchObject({ dailyCap: expect.any(Number) });
  });

  it("re-plans waiting emails when the switch changes", async () => {
    const { workspaceId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "America/New_York" },
      { name: "Ines Example" },
    ]);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });

    expect(await setDeliverInMorning(workspaceId, campaignId, false, BERLIN_DAWN)).toBe(true);
    let people = await byName(workspaceId, campaignId);
    expect(people.get("Mara Example")?.sendAfter).toBeNull();

    expect(await setDeliverInMorning(workspaceId, campaignId, true, BERLIN_DAWN)).toBe(true);
    people = await byName(workspaceId, campaignId);
    const mara = people.get("Mara Example");
    expect(mara?.sendAfter).toEqual(expectedSlot(mara?.messageId ?? "", "America/New_York"));
    expect(people.get("Ines Example")?.sendAfter).toBeNull();
    const [row] = await db()
      .select({ deliverInMorning: campaign.deliverInMorning })
      .from(campaign)
      .where(eq(campaign.id, campaignId));
    expect(row?.deliverInMorning).toBe(true);
  });

  it("refuses a campaign of another workspace", async () => {
    const { campaignId } = await setup([]);
    const other = await createWorkspace();
    expect(await setDeliverInMorning(other, campaignId, false)).toBe(false);
  });

  it("forgets the slot when the message goes back to draft", async () => {
    const { workspaceId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "Europe/Berlin" },
    ]);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    const mara = (await byName(workspaceId, campaignId)).get("Mara Example");
    const messageId = mara?.messageId ?? "";
    expect(await cancelMessage(workspaceId, messageId, userId)).toBe(true);
    expect(await reopenMessage(workspaceId, messageId, userId)).toBe(true);
    const [row] = await db()
      .select({ state: message.state, sendAfter: message.sendAfter })
      .from(message)
      .where(eq(message.id, messageId));
    expect(row).toEqual({ state: "draft", sendAfter: null });
  });
});

describe("send later", () => {
  const HOUR = 3_600_000;
  const after = (ms: number) => new Date(BERLIN_DAWN.getTime() + ms);
  const idOf = async (workspaceId: string, campaignId: string, name: string) => {
    const person = (await byName(workspaceId, campaignId)).get(name);
    if (!person) throw new Error(`no ${name}`);
    return person.messageId;
  };

  it("holds an approved email until its delay is over, and only that one", async () => {
    const { workspaceId, accountId, campaignId, userId } = await setup(
      [{ name: "Mara Example" }, { name: "Ines Example" }],
      { morning: false },
    );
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
      deliverInMorning: false,
      recipients,
      now: BERLIN_DAWN,
    });
    expect(estimate.get(mara)).toEqual(after(3 * HOUR));
    expect(estimate.get(ines)).toEqual(BERLIN_DAWN);

    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    const people = await byName(workspaceId, campaignId);
    expect(people.get("Mara Example")).toMatchObject({
      state: "queued",
      sendAfter: after(3 * HOUR),
    });
    expect(people.get("Ines Example")).toMatchObject({ state: "queued", sendAfter: null });

    const { deps, sent, setClock } = fakeDeps(BERLIN_DAWN);
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    setClock(after(3 * HOUR - 1000));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toEqual({ kind: "idle" });
    setClock(after(3 * HOUR));
    expect(await sendNextEmail(workspaceId, accountId, deps)).toMatchObject({ kind: "sent" });
    expect(sent.map((outgoing) => outgoing.messageId)).toEqual([ines, mara]);
    // Gone is gone.
    expect(await setSendDelay(workspaceId, campaignId, [mara, ines], 60)).toBe(0);
  });

  it("counts from now for an email that waits, and gives its morning back without a delay", async () => {
    const { workspaceId, campaignId, userId } = await setup([
      { name: "Mara Example", timezone: "Europe/Berlin" },
    ]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
    const sendAfter = async () =>
      (await byName(workspaceId, campaignId)).get("Mara Example")?.sendAfter;

    expect(await setSendDelay(workspaceId, campaignId, [mara], 60, after(HOUR))).toBe(1);
    expect(await sendAfter()).toEqual(after(2 * HOUR));
    // The morning switch is for everybody else.
    await setDeliverInMorning(workspaceId, campaignId, false, BERLIN_DAWN);
    expect(await sendAfter()).toEqual(after(2 * HOUR));
    await setDeliverInMorning(workspaceId, campaignId, true, BERLIN_DAWN);
    expect(await sendAfter()).toEqual(after(2 * HOUR));

    expect(await setSendDelay(workspaceId, campaignId, [mara], null, BERLIN_DAWN)).toBe(1);
    expect(await sendAfter()).toEqual(expectedSlot(mara, "Europe/Berlin"));
  });

  it("keeps the delay when the message goes back to draft, and starts it again", async () => {
    const { workspaceId, campaignId, userId } = await setup([{ name: "Mara Example" }]);
    const mara = await idOf(workspaceId, campaignId, "Mara Example");
    await setSendDelay(workspaceId, campaignId, [mara], 60);
    await approveMessages(workspaceId, campaignId, null, userId, { now: BERLIN_DAWN });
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
      const { workspaceId, campaignId, userId } = await setup(people(count), { morning: false });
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
