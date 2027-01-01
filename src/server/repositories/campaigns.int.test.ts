import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { countQueries } from "@tests/integration/count-queries";
import {
  createChannelAccount,
  createPlayableTrack,
  createTrack,
  createWorkspace,
} from "@tests/integration/fixtures";
import { encrypt } from "@/server/crypto/encryption";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  listenSession,
  message,
  messageTransition,
  track,
  trackAsset,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { previewMessage, previewStoredBody } from "@/server/domain/message-preview";
import { matchesFilters, MAX_PICKS, NO_FILTERS } from "@/server/domain/campaign-recipients";
import type { MessageEvent, TransitionActor } from "@/server/domain/message-state";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { saveArtistProfile } from "./artist-profile";
import {
  CANDIDATE_LIMIT,
  addRecipientChannels,
  addRecipients,
  approveMessages,
  cancelMessage,
  createCampaign,
  getCampaign,
  getCampaignProgress,
  getLastCampaignSettings,
  getPreviewRows,
  listCampaignRecipients,
  CAMPAIGNS_PAGE_SIZE,
  listCampaigns,
  listRecipientCandidates,
  removeRecipient,
  listRenderProblems,
  reopenMessage,
  resetMessageText,
  saveCampaignTemplate,
  saveMessageText,
  type RenderProblem,
} from "./campaigns";
import { createContact } from "./contacts";
import { loadPreviewData } from "@/server/services/campaign-preview";
import { saveCatalogSettings } from "@/server/services/catalog";
import { recordOptOut } from "@/server/services/suppression";
import { applyMessageTransition, applyMessageTransitions } from "./messages";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const TEMPLATE = {
  subject: "New track for {{first_name}}: {{track}}",
  body: "Hi {{first_name}},\n\n{{track}} at {{bpm}} BPM.\n{{listen_link}}\n\n{{artist}}",
};

async function contactIn(workspaceId: string, fields: Record<string, unknown>): Promise<string> {
  const parsed = parseContactInput(fields);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  const saved = await createContact(workspaceId, parsed.contact);
  if (!saved.ok) throw new Error(saved.error);
  return saved.id;
}

/** Fictional people with an email address: "Person0" and on. */
async function peopleIn(workspaceId: string, count: number): Promise<string[]> {
  const rows = await db()
    .insert(contact)
    .values(
      Array.from({ length: count }, (_, index) => ({
        workspaceId,
        name: `Person${index}`,
        email: `p${index}@example.com`,
        emailNormalized: `p${index}@example.com`,
      })),
    )
    .returning({ id: contact.id });
  return rows.map(({ id }) => id);
}

/** Waits until a statement in this database waits for a lock. */
async function somethingWaits() {
  await expect
    .poll(async () => {
      const { rows } = await db().execute(
        sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return rows.length;
    })
    .toBeGreaterThan(0);
}

async function setup(options: { profile?: boolean } = {}) {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await db().insert(workspaceMember).values({ workspaceId, userId: owner.id, role: "owner" });
  if (options.profile ?? true) {
    await saveArtistProfile(workspaceId, {
      displayName: "Nova Lights",
      bio: undefined,
      signature: undefined,
      links: {},
    });
  }
  const trackId = await createPlayableTrack(workspaceId);
  await db().update(track).set({ version: "Extended Mix", bpm: 124 }).where(eq(track.id, trackId));
  const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
  const created = await createCampaign(
    workspaceId,
    {
      name: "Night Drive promo",
      trackId,
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    },
    owner.id,
  );
  if (!created.ok) throw new Error(created.field);
  return { workspaceId, userId: owner.id, trackId, accountId, campaignId: created.id };
}

describe("campaigns", () => {
  it("creates a draft campaign only from the workspace's own track and account", async () => {
    const { workspaceId, userId, trackId, accountId, campaignId } = await setup();
    const other = await createWorkspace();
    const settings = {
      name: "Elsewhere",
      trackId,
      channelAccountId: accountId,
      linkExpiryDays: 30,
      allowDownload: false,
    };
    expect(await createCampaign(other, settings, userId)).toEqual({ ok: false, field: "trackId" });
    expect(
      await createCampaign(workspaceId, { ...settings, channelAccountId: randomUUID() }, userId),
    ).toEqual({ ok: false, field: "channelAccountId" });

    // With an account connected, the artist chooses one.
    expect(
      await createCampaign(workspaceId, { ...settings, channelAccountId: null }, userId),
    ).toEqual({ ok: false, field: "channelAccountId" });

    expect(await getCampaign(workspaceId, campaignId)).toMatchObject({
      name: "Night Drive promo",
      status: "draft",
      trackTitle: "Night Drive",
      accountFromEmail: "nova@example.com",
      subjectTemplate: null,
    });
    expect(await getCampaign(other, campaignId)).toBeNull();
    expect((await listCampaigns(workspaceId)).campaigns.map((row) => row.id)).toEqual([campaignId]);
  });

  it("shows campaigns in pages, and finds one by its name or track on any of them", async () => {
    const { workspaceId, userId, trackId, accountId, campaignId } = await setup();
    for (let index = 0; index < CAMPAIGNS_PAGE_SIZE; index += 1) {
      await createCampaign(
        workspaceId,
        {
          name: `Later ${index}`,
          trackId,
          channelAccountId: accountId,
          linkExpiryDays: 30,
          allowDownload: false,
        },
        userId,
      );
    }
    const first = await listCampaigns(workspaceId);
    expect(first.pages).toMatchObject({ pageCount: 2, total: CAMPAIGNS_PAGE_SIZE + 1 });
    expect(first.campaigns).toHaveLength(CAMPAIGNS_PAGE_SIZE);
    const ids = async (options: { query?: string; page?: number }) =>
      (await listCampaigns(workspaceId, options)).campaigns.map((row) => row.id);
    expect(await ids({ page: 2 })).toEqual([campaignId]);
    expect(await ids({ query: "promo night" })).toEqual([campaignId]);
    expect((await listCampaigns(workspaceId, { query: "night drive" })).pages.total).toBe(
      CAMPAIGNS_PAGE_SIZE + 1,
    );
    expect(await ids({ query: "nothing like it" })).toEqual([]);
  });

  it("sends by hand without an email account, and by email once one is connected", async () => {
    // The first workspace has an account, which never counts for the second.
    const { userId } = await setup();
    const workspaceId = await createWorkspace();
    const trackId = await createTrack(workspaceId);
    const created = await createCampaign(
      workspaceId,
      {
        name: "By hand",
        trackId,
        channelAccountId: null,
        linkExpiryDays: 30,
        allowDownload: false,
      },
      userId,
    );
    if (!created.ok) throw new Error(created.field);
    const kai = await contactIn(workspaceId, {
      name: "Kai Example",
      email: "kai@example.com",
      instagramHandle: "kai.example",
    });
    const lena = await contactIn(workspaceId, { name: "Lena Example", email: "lena@example.com" });

    // Email is off, also for a request that asks for it, and Instagram is ticked instead.
    const before = await listRecipientCandidates(workspaceId, created.id, {});
    expect(before.map(({ name, block, defaultChannel }) => [name, block, defaultChannel])).toEqual([
      ["Kai Example", null, "instagram"],
      ["Lena Example", "no_email_account", null],
    ]);
    expect(
      await addRecipientChannels(
        workspaceId,
        created.id,
        [
          { contactId: kai, channel: "email" },
          { contactId: kai, channel: "instagram" },
          { contactId: lena, channel: "email" },
        ],
        userId,
      ),
    ).toEqual({ added: 1, skipped: 2 });
    expect((await getCampaign(workspaceId, created.id))?.channelAccountId).toBeNull();

    const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    const after = await listRecipientCandidates(workspaceId, created.id, {});
    expect(after.map((candidate) => candidate.channels.email)).toEqual(["available", "available"]);
    expect(
      await addRecipientChannels(
        workspaceId,
        created.id,
        [{ contactId: lena, channel: "email" }],
        userId,
      ),
    ).toEqual({ added: 1, skipped: 0 });
    expect((await getCampaign(workspaceId, created.id))?.channelAccountId).toBe(accountId);
    const messages = await db()
      .select({ to: message.toAddress, accountId: message.channelAccountId })
      .from(message)
      .where(eq(message.workspaceId, workspaceId))
      .orderBy(message.toAddress);
    expect(messages).toEqual([
      { to: "kai.example", accountId: null },
      { to: "lena@example.com", accountId },
    ]);
  });

  it("finds the same people as the search on the page itself", async () => {
    const { workspaceId, campaignId } = await setup();
    await contactIn(workspaceId, {
      name: "Sam 100% Example",
      alias: "DJ Harbour",
      email: "sam_one@example.com",
      instagramHandle: "sam.example",
      tags: ["djs"],
      genres: ["techno"],
    });
    await contactIn(workspaceId, {
      name: "Lena Example",
      whatsappNumber: "+447700900123",
      tags: ["djs", "labels"],
    });
    await contactIn(workspaceId, { name: "Theo Example", email: "theo@example.com" });
    const everyone = await listRecipientCandidates(workspaceId, campaignId, {});
    expect(everyone).toHaveLength(3);
    for (const filters of [
      { q: "EXAMPLE" },
      { q: "harbour" },
      { q: "%" },
      { q: "sam_" },
      { q: "sam.ex" },
      { q: "07700 900" },
      { q: "nobody" },
      { tag: "djs" },
      { tag: "djs", genre: "techno" },
      { q: "lena", tag: "labels" },
    ]) {
      const all = { ...NO_FILTERS, ...filters };
      const server = await listRecipientCandidates(workspaceId, campaignId, {
        query: all.q,
        tag: all.tag,
        genre: all.genre,
      });
      expect(
        everyone.filter((person) => matchesFilters(person, all)).map((person) => person.name),
        JSON.stringify(filters),
      ).toEqual(server.map((person) => person.name));
    }
  });

  it("lists nobody for the campaign of another workspace", async () => {
    const { campaignId } = await setup();
    const other = await setup();
    await contactIn(other.workspaceId, { name: "Mara Example", email: "mara@example.com" });
    expect(await listRecipientCandidates(other.workspaceId, campaignId, {})).toEqual([]);
  });

  it("adds everyone who was picked, also more people than the page lists at once", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const people = await peopleIn(workspaceId, CANDIDATE_LIMIT + 5);
    expect(await listRecipientCandidates(workspaceId, campaignId, {})).toHaveLength(
      CANDIDATE_LIMIT,
    );
    // A whole list is asked for with as many as can be added at once.
    expect(await listRecipientCandidates(workspaceId, campaignId, {}, MAX_PICKS)).toHaveLength(
      CANDIDATE_LIMIT + 5,
    );
    expect(
      await addRecipientChannels(
        workspaceId,
        campaignId,
        people.map((contactId) => ({ contactId, channel: "email" as const })),
        userId,
      ),
    ).toEqual({ added: CANDIDATE_LIMIT + 5, skipped: 0 });
  });

  it("takes as many trips to the database for many people as for a few", async () => {
    const trips = async (count: number) => {
      const { workspaceId, userId, campaignId } = await setup();
      const picks = (await peopleIn(workspaceId, count)).map((contactId) => ({
        contactId,
        channel: "email" as const,
      }));
      return {
        add: await countQueries(() => addRecipientChannels(workspaceId, campaignId, picks, userId)),
        save: await countQueries(() => saveCampaignTemplate(workspaceId, campaignId, TEMPLATE)),
        approve: await countQueries(() => approveMessages(workspaceId, campaignId, null, userId)),
      };
    };
    expect(await trips(40)).toEqual(await trips(2));
  });

  it("adds, writes and approves the 1,500 people that can be picked at once", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const ids = await peopleIn(workspaceId, MAX_PICKS);
    const optedOut = ids.slice(0, 2);
    const late = ids.slice(2, 5);
    for (const id of optedOut) {
      await recordOptOut(workspaceId, id, { source: "manual", actor: { kind: "user", userId } });
    }
    expect(await addRecipients(workspaceId, campaignId, ids, userId)).toEqual({
      added: MAX_PICKS - 2,
      skipped: 2,
    });
    expect(await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE)).toEqual({
      ok: true,
      rendered: MAX_PICKS - 2,
      personal: 0,
      unrendered: 0,
      missing: [],
    });
    for (const id of late) {
      await recordOptOut(workspaceId, id, { source: "manual", actor: { kind: "user", userId } });
    }
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({
      approved: MAX_PICKS - 5,
    });

    const rows = await db()
      .select({
        contactId: campaignRecipient.contactId,
        name: contact.name,
        email: contact.email,
        toAddress: message.toAddress,
        subject: message.subject,
        state: message.state,
        approvedBy: message.approvedBy,
        links: sql<number>`(select count(*)::int from listen_link where campaign_recipient_id = ${campaignRecipient.id})`,
        log: sql<
          string[]
        >`(select array_agg(actor_kind || ':' || to_state order by to_state) from message_transition where message_id = ${message.id})`,
      })
      .from(message)
      .innerJoin(campaignRecipient, eq(campaignRecipient.id, message.campaignRecipientId))
      .innerJoin(contact, eq(contact.id, campaignRecipient.contactId))
      .where(eq(message.workspaceId, workspaceId));
    expect(rows).toHaveLength(MAX_PICKS - 2);
    // Everybody has their own words and address, and every step is in their log.
    for (const row of rows) {
      const kept = row.contactId !== null && late.includes(row.contactId);
      expect(row).toMatchObject({
        toAddress: row.email,
        subject: `New track for ${row.name}: Night Drive (Extended Mix)`,
        links: 1,
        ...(kept
          ? { state: "draft", approvedBy: null, log: ["user:draft"] }
          : {
              state: "queued",
              approvedBy: userId,
              log: ["user:draft", "user:approved", "system:queued"],
            }),
      });
    }
    // A slow computer needs more than the usual five seconds for so many rows.
  }, 30_000);

  it("writes names with quotes, backslashes and braces as they are", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const names = ['Ana "Loud" Example', "O'Neil\\Example", "Comma, Example", "NULL"];
    const ids: string[] = [];
    for (const [index, name] of names.entries()) {
      ids.push(await contactIn(workspaceId, { name, email: `special${index}@example.com` }));
    }
    await addRecipients(workspaceId, campaignId, ids, userId);
    await saveCampaignTemplate(workspaceId, campaignId, {
      subject: "For {{name}}",
      body: 'Hi "{{name}}" \\ {x}\n{{listen_link}}',
    });
    const rows = await db()
      .select({ name: contact.name, subject: message.subject, body: message.body })
      .from(message)
      .innerJoin(campaignRecipient, eq(campaignRecipient.id, message.campaignRecipientId))
      .innerJoin(contact, eq(contact.id, campaignRecipient.contactId))
      .where(eq(message.workspaceId, workspaceId));
    expect(rows.map((row) => row.name).sort()).toEqual([...names].sort());
    for (const row of rows) {
      expect(row.subject).toBe(`For ${row.name}`);
      expect(row.body).toContain(`Hi "${row.name}" \\ {x}`);
    }
  });

  it("adds someone once per channel, however often they are picked", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, {
      name: "Mara Example",
      email: "mara@example.com",
      instagramHandle: "mara_example",
    });
    const picks = [
      { contactId: mara, channel: null },
      { contactId: mara, channel: "email" as const },
      { contactId: mara, channel: "instagram" as const },
    ];
    expect(await addRecipientChannels(workspaceId, campaignId, picks, userId)).toEqual({
      added: 2,
      skipped: 1,
    });
    expect(await addRecipientChannels(workspaceId, campaignId, picks, userId)).toEqual({
      added: 0,
      skipped: 3,
    });
    expect(await listCampaignRecipients(workspaceId, campaignId)).toHaveLength(2);
  });

  it("remembers the settings of the artist's own last campaign, per workspace", async () => {
    const { workspaceId, userId, trackId, accountId, campaignId } = await setup();
    const mine = async (overrides: Partial<typeof campaign.$inferInsert> = {}) => {
      const [row] = await db()
        .insert(campaign)
        .values({
          workspaceId,
          trackId,
          channelAccountId: accountId,
          name: "Next",
          linkExpiryDays: 14,
          allowDownload: true,
          feedbackBeforeDownload: true,
          playLimit: 3,
          createdBy: userId,
          ...overrides,
        })
        .returning({ id: campaign.id });
      if (!row) throw new Error("no campaign");
      return row.id;
    };
    expect(await getLastCampaignSettings(workspaceId)).toMatchObject({
      campaignId,
      allowDownload: false,
    });
    const settings = {
      campaignId: await mine(),
      channelAccountId: accountId,
      linkExpiryDays: 14,
      allowDownload: true,
      feedbackBeforeDownload: true,
      playLimit: 3,
      downloadsLeftOut: false,
    };
    expect(await getLastCampaignSettings(workspaceId)).toEqual(settings);

    // What LinkTrack made by itself, or for show, is not the artist's choice.
    await mine({ isSample: true, linkExpiryDays: 1 });
    await mine({ releaseThanks: true, linkExpiryDays: 1 });
    await mine({ createdBy: null, linkExpiryDays: 1 });
    expect(await getLastCampaignSettings(workspaceId)).toEqual(settings);

    expect(await getLastCampaignSettings(await createWorkspace())).toBeNull();

    // A preset's draft for a new track, from when those still had a creator.
    const old = await mine({ name: "Night Drive: Techno DJs" });
    expect(await getLastCampaignSettings(workspaceId)).toEqual({
      ...settings,
      campaignId: old,
      allowDownload: false,
      downloadsLeftOut: true,
    });
  });

  it("counts the people and the messages that still need approval, per workspace", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    expect(await getCampaignProgress(workspaceId, campaignId, "draft")).toEqual({
      status: "draft",
      recipients: 0,
      drafts: 0,
    });
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    const ines = await contactIn(workspaceId, { name: "Ines Example", email: "ines@example.com" });
    await addRecipients(workspaceId, campaignId, [mara, ines], userId);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    const [first] = await listCampaignRecipients(workspaceId, campaignId);
    await approveMessages(workspaceId, campaignId, [first?.messageId ?? ""], userId);
    expect(await getCampaignProgress(workspaceId, campaignId, "draft")).toMatchObject({
      recipients: 2,
      drafts: 1,
    });
    expect(await getCampaignProgress(await createWorkspace(), campaignId, "draft")).toMatchObject({
      recipients: 0,
      drafts: 0,
    });
  });

  it("adds only contacts who may receive the track, as drafts", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    const quiet = await contactIn(workspaceId, {
      name: "Quiet Example",
      email: "quiet@example.com",
      doNotContact: true,
    });
    const soundcloudOnly = await contactIn(workspaceId, {
      name: "Theo Example",
      soundcloudUrl: "theo-example",
    });
    const foreign = await contactIn(await createWorkspace(), {
      name: "Foreign Example",
      email: "foreign@example.com",
    });

    expect(
      await addRecipients(workspaceId, campaignId, [mara, quiet, soundcloudOnly, foreign], userId),
    ).toEqual({ added: 2, skipped: 2 });
    expect(await addRecipients(workspaceId, campaignId, [mara], userId)).toEqual({
      added: 0,
      skipped: 1,
    });

    const candidates = await listRecipientCandidates(workspaceId, campaignId, {});
    expect(
      Object.fromEntries(candidates.map((candidate) => [candidate.name, candidate.block])),
    ).toEqual({
      "Mara Example": "already_added",
      "Quiet Example": "do_not_contact",
      // Without an email address, the contact gets the campaign on SoundCloud.
      "Theo Example": "already_added",
    });

    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(recipient).toMatchObject({
      contactId: mara,
      name: "Mara Example",
      toAddress: "mara@example.com",
      state: "draft",
      subject: null,
      body: null,
    });
    const transitions = await db()
      .select({ from: messageTransition.fromState, to: messageTransition.toState })
      .from(messageTransition)
      .where(eq(messageTransition.messageId, recipient?.messageId ?? ""));
    expect(transitions).toEqual([{ from: null, to: "draft" }]);
  });

  it("adds a contact once per channel, Instagram too, each with its own message and link", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, {
      name: "Mara Example",
      email: "mara@example.com",
      soundcloudUrl: "mara-example",
      trackstackInboxUrl: "https://tstack.link/mara-example",
      instagramHandle: "@Mara.Example",
    });

    expect(
      await addRecipientChannels(
        workspaceId,
        campaignId,
        [
          { contactId: mara, channel: "email" },
          { contactId: mara, channel: "soundcloud" },
          { contactId: mara, channel: "soundcloud" },
        ],
        userId,
      ),
    ).toEqual({ added: 2, skipped: 0 });
    const [candidate] = await listRecipientCandidates(workspaceId, campaignId, {});
    expect(candidate).toMatchObject({
      channels: {
        email: "already_added",
        soundcloud: "already_added",
        trackstack: "available",
        instagram: "available",
      },
      defaultChannel: "trackstack",
      block: null,
    });
    expect(
      await addRecipientChannels(
        workspaceId,
        campaignId,
        [
          { contactId: mara, channel: "email" },
          { contactId: mara, channel: "trackstack" },
          { contactId: mara, channel: "instagram" },
        ],
        userId,
      ),
    ).toEqual({ added: 2, skipped: 1 });
    expect((await listRecipientCandidates(workspaceId, campaignId, {}))[0]?.block).toBe(
      "already_added",
    );

    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    const recipients = await listCampaignRecipients(workspaceId, campaignId);
    const byChannel = Object.fromEntries(recipients.map((row) => [row.channel, row]));
    expect(byChannel.email).toMatchObject({
      toAddress: "mara@example.com",
      subject: "New track for Mara: Night Drive (Extended Mix)",
    });
    // Assisted channels have no subject and never use the mail account.
    expect(byChannel.soundcloud).toMatchObject({
      toAddress: "https://soundcloud.com/mara-example",
      subject: null,
    });
    expect(byChannel.soundcloud?.body).toContain("Hi Mara,");
    expect(byChannel.trackstack?.toAddress).toBe("https://tstack.link/mara-example");
    expect(byChannel.instagram).toMatchObject({ toAddress: "mara.example", subject: null });
    const accounts = await db()
      .select({ channelAccountId: message.channelAccountId })
      .from(message)
      .where(eq(message.id, byChannel.soundcloud?.messageId ?? ""));
    expect(accounts).toEqual([{ channelAccountId: null }]);
    const links = await db()
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(eq(listenLink.workspaceId, workspaceId));
    expect(links).toHaveLength(4);

    // Approval sends email to the paced queue and the others to the send-by-hand list.
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 4 });
    const states = Object.fromEntries(
      (await listCampaignRecipients(workspaceId, campaignId)).map((row) => [
        row.channel,
        row.state,
      ]),
    );
    expect(states).toEqual({
      email: "queued",
      soundcloud: "awaiting_manual",
      trackstack: "awaiting_manual",
      instagram: "awaiting_manual",
    });
  });

  it("accepts {{soundcloud_link}} only when the track has a SoundCloud link", async () => {
    const { workspaceId, userId, trackId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    await addRecipients(workspaceId, campaignId, [mara], userId);
    const template = { subject: "{{track}}", body: "{{listen_link}}\n{{soundcloud_link}}" };

    expect(await getCampaign(workspaceId, campaignId)).toMatchObject({
      trackHasSoundCloudLink: false,
    });
    expect(await saveCampaignTemplate(workspaceId, campaignId, template)).toMatchObject({
      ok: false,
      problem: {
        error: "invalid_template",
        bodyIssues: [{ code: "soundcloud_link_unavailable" }],
      },
    });

    await db()
      .insert(trackAsset)
      .values({
        workspaceId,
        trackId,
        kind: "soundcloud_secret",
        purpose: "stream",
        urlEncrypted: encrypt("asset-url", "https://soundcloud.com/nova-lights/night-drive/s-Ab12"),
        urlDisplay: "soundcloud.com/nova-lights/night-drive/s-•••••",
      });
    expect(await getCampaign(workspaceId, campaignId)).toMatchObject({
      trackHasSoundCloudLink: true,
    });
    expect(await saveCampaignTemplate(workspaceId, campaignId, template)).toMatchObject({
      ok: true,
      rendered: 1,
    });
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(recipient?.body).toBe("{{listen_link}}\n{{soundcloud_link}}");
  });

  it("replaces only a saved message the artist knows of", async () => {
    const { workspaceId, campaignId } = await setup();
    const other = { ...TEMPLATE, subject: "From another tab" };
    const mine = { ...TEMPLATE, subject: "Mine" };
    const save = (template: typeof TEMPLATE, known: (typeof TEMPLATE | null)[]) =>
      saveCampaignTemplate(workspaceId, campaignId, template, known);
    const subject = async () => (await getCampaign(workspaceId, campaignId))?.subjectTemplate;

    expect(await save(other, [null])).toMatchObject({ ok: true });
    // The first tab still believes that nothing is saved.
    expect(await save(mine, [null])).toEqual({ ok: false, error: "changed_elsewhere" });
    expect(await subject()).toBe("From another tab");
    // The same text once more is no loss, such as a save sent twice.
    expect(await save(other, [null])).toMatchObject({ ok: true });
    // Told of the newer one, the artist's press replaces it.
    expect(await save(mine, [other])).toMatchObject({ ok: true });
    expect(await subject()).toBe("Mine");
  });

  it("writes each channel its own text, also for people who join later", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const person = (name: string, number: string) =>
      contactIn(workspaceId, {
        name,
        email: `${name.slice(0, 4).toLowerCase()}@example.com`,
        whatsappNumber: number,
      });
    const mara = await person("Mara Example", "+447700900101");
    const ines = await person("Ines Example", "+447700900102");
    const both = (contactId: string) =>
      (["email", "whatsapp"] as const).map((channel) => ({ contactId, channel }));
    await addRecipientChannels(workspaceId, campaignId, both(mara), userId);
    const texts = {
      subject: "{{track}}",
      body: "Long, {{first_name}}: {{listen_link}}",
      channels: { whatsapp: "Short, {{first_name}}: {{listen_link}}" },
    };
    const said = async () =>
      (await listCampaignRecipients(workspaceId, campaignId))
        .map(
          (row) =>
            `${row.name} ${row.channel}: ${row.subject === null ? "-" : "subject"} ${row.body}`,
        )
        .sort();

    expect(await saveCampaignTemplate(workspaceId, campaignId, texts)).toMatchObject({
      ok: true,
      rendered: 2,
      personal: 0,
    });
    await addRecipientChannels(workspaceId, campaignId, both(ines), userId);
    const expected = [
      "Ines Example email: subject Long, Ines: {{listen_link}}",
      "Ines Example whatsapp: - Short, Ines: {{listen_link}}",
      "Mara Example email: subject Long, Mara: {{listen_link}}",
      "Mara Example whatsapp: - Short, Mara: {{listen_link}}",
    ];
    expect(await said()).toEqual(expected);
    expect((await getCampaign(workspaceId, campaignId))?.channelTexts).toEqual(texts.channels);

    // Nobody changed a text by hand, so each follows its own channel's.
    const changed = { ...texts, channels: { whatsapp: "Hey {{first_name}} {{listen_link}}" } };
    expect(await saveCampaignTemplate(workspaceId, campaignId, changed, [texts])).toMatchObject({
      rendered: 4,
      personal: 0,
    });
    expect(await said()).toEqual(expected.map((line) => line.replace(/Short, (\w+):/, "Hey $1")));
    // Another tab that knows only the first texts replaces nothing.
    expect(await saveCampaignTemplate(workspaceId, campaignId, texts, [texts])).toEqual({
      ok: false,
      error: "changed_elsewhere",
    });
    // Without a text of its own, a channel gets the one for everyone.
    await saveCampaignTemplate(workspaceId, campaignId, { ...texts, channels: {} });
    expect((await said())[3]).toBe("Mara Example whatsapp: - Long, Mara: {{listen_link}}");
  });

  it("says which channel's text has a mistake, and saves nothing then", async () => {
    const { workspaceId, campaignId } = await setup();
    const broken = { ...TEMPLATE, channels: { instagram: "Hi {{nope}}" } };
    expect(await saveCampaignTemplate(workspaceId, campaignId, broken)).toMatchObject({
      ok: false,
      error: "render",
      channel: "instagram",
      problem: { error: "invalid_template" },
    });
    expect((await getCampaign(workspaceId, campaignId))?.subjectTemplate).toBeNull();
  });

  it("renders drafts from the template and keeps personal texts", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    const ines = await contactIn(workspaceId, { name: "Ines Example", email: "ines@example.com" });
    await addRecipients(workspaceId, campaignId, [mara, ines], userId);

    expect(
      await saveCampaignTemplate(workspaceId, campaignId, { subject: "Hi {{nope}}", body: "x" }),
    ).toMatchObject({ ok: false, problem: { error: "invalid_template" } });
    expect(await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE)).toEqual({
      ok: true,
      rendered: 2,
      personal: 0,
      unrendered: 0,
      missing: [],
    });
    expect(await saveCampaignTemplate(await createWorkspace(), campaignId, TEMPLATE)).toEqual({
      ok: false,
      error: "not_found",
    });
    const recipients = await listCampaignRecipients(workspaceId, campaignId);
    const ines0 = recipients.find((row) => row.name === "Ines Example");
    const mara0 = recipients.find((row) => row.name === "Mara Example");
    expect(mara0).toMatchObject({
      subject: "New track for Mara: Night Drive (Extended Mix)",
      body: "Hi Mara,\n\nNight Drive (Extended Mix) at 124 BPM.\n{{listen_link}}\n\nNova Lights",
    });

    expect(
      await saveMessageText(workspaceId, ines0?.messageId ?? "", {
        subject: "For you, {{first_name}}",
        body: "Ines, this one is for your Sunday set: {{listen_link}}",
      }),
    ).toMatchObject({ ok: true });
    expect(
      await saveCampaignTemplate(workspaceId, campaignId, { ...TEMPLATE, subject: "{{track}}" }),
    ).toEqual({ ok: true, rendered: 1, personal: 1, unrendered: 0, missing: [] });
    const after = await listCampaignRecipients(workspaceId, campaignId);
    expect(after.find((row) => row.name === "Ines Example")?.subject).toBe("For you, Ines");
    expect(after.find((row) => row.name === "Mara Example")?.subject).toBe(
      "Night Drive (Extended Mix)",
    );

    expect(await resetMessageText(workspaceId, ines0?.messageId ?? "")).toBe(true);
    const reset = await listCampaignRecipients(workspaceId, campaignId);
    expect(reset.find((row) => row.name === "Ines Example")?.subject).toBe(
      "Night Drive (Extended Mix)",
    );
  });

  it("uses the account name as the artist when no profile exists", async () => {
    const { workspaceId, userId, campaignId } = await setup({ profile: false });
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    await addRecipients(workspaceId, campaignId, [mara], userId);
    expect(await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE)).toEqual({
      ok: true,
      rendered: 1,
      personal: 0,
      unrendered: 0,
      missing: [],
    });

    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(recipient?.body).toContain("\n\nNova Lights");
    expect(await listRenderProblems(workspaceId, campaignId)).toEqual(new Map());
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 1 });
  });

  it("says why drafts have no text, with as many trips for many as for a few", async () => {
    const emptyFor = async (count: number) => {
      const { workspaceId, userId, campaignId, trackId } = await setup();
      await db().update(track).set({ bpm: null }).where(eq(track.id, trackId));
      await addRecipients(workspaceId, campaignId, await peopleIn(workspaceId, count), userId);
      await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
      let problems = new Map<string, RenderProblem>();
      const trips = await countQueries(async () => {
        problems = await listRenderProblems(workspaceId, campaignId);
      });
      const ids = (await listCampaignRecipients(workspaceId, campaignId)).map(
        (recipient) => recipient.messageId,
      );
      expect([...problems.keys()].sort()).toEqual(ids.sort());
      expect(new Set([...problems.values()].map((problem) => JSON.stringify(problem)))).toEqual(
        new Set([JSON.stringify({ ok: false, error: "missing_values", fields: ["bpm"] })]),
      );
      expect(await listRenderProblems(await createWorkspace(), campaignId)).toEqual(new Map());
      // Once the value is there, a draft that is still empty has no reason to show.
      await db().update(track).set({ bpm: 124 }).where(eq(track.id, trackId));
      expect(await listRenderProblems(workspaceId, campaignId)).toEqual(new Map());
      return trips;
    };
    expect(await emptyFor(40)).toBe(await emptyFor(1));
  });

  it("approves ready drafts explicitly, and cancels, reopens and removes", async () => {
    const { workspaceId, userId, campaignId, trackId } = await setup();
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    const ines = await contactIn(workspaceId, { name: "Ines Example", email: "ines@example.com" });
    await addRecipients(workspaceId, campaignId, [mara, ines], userId);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    const byName = async () =>
      Object.fromEntries(
        (await listCampaignRecipients(workspaceId, campaignId)).map((row) => [row.name, row]),
      );
    const before = await byName();

    expect(
      await approveMessages(
        workspaceId,
        campaignId,
        [before["Mara Example"]?.messageId ?? ""],
        userId,
      ),
    ).toEqual({ approved: 1 });
    const [approved] = await db()
      .select({ approvedBy: message.approvedBy, approvedAt: message.approvedAt })
      .from(message)
      .where(eq(message.id, before["Mara Example"]?.messageId ?? ""));
    expect(approved?.approvedBy).toBe(userId);
    expect(approved?.approvedAt).toBeInstanceOf(Date);
    expect(
      await db()
        .select({ actor: messageTransition.actorKind, user: messageTransition.actorUserId })
        .from(messageTransition)
        .where(
          and(
            eq(messageTransition.messageId, before["Mara Example"]?.messageId ?? ""),
            eq(messageTransition.toState, "approved"),
          ),
        ),
    ).toEqual([{ actor: "user", user: userId }]);

    // An approved message cannot be edited or removed; the artist cancels it first.
    expect(
      await saveMessageText(workspaceId, before["Mara Example"]?.messageId ?? "", TEMPLATE),
    ).toEqual({ ok: false, error: "not_a_draft" });
    expect(await removeRecipient(workspaceId, before["Mara Example"]?.recipientId ?? "")).toBe(
      false,
    );
    expect(await cancelMessage(workspaceId, before["Mara Example"]?.messageId ?? "", userId)).toBe(
      true,
    );
    expect(await reopenMessage(workspaceId, before["Mara Example"]?.messageId ?? "", userId)).toBe(
      true,
    );
    expect((await byName())["Mara Example"]?.state).toBe("draft");

    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 2 });
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });

    // Approved messages for this track warn about the contact in another
    // campaign for it, but never keep them out (maintainer, 2026-12-17).
    const second = await createCampaign(
      workspaceId,
      {
        name: "Second push",
        trackId,
        channelAccountId: (await getCampaign(workspaceId, campaignId))?.channelAccountId ?? "",
        linkExpiryDays: 30,
        allowDownload: false,
      },
      userId,
    );
    if (!second.ok) throw new Error(second.field);
    const candidates = await listRecipientCandidates(workspaceId, second.id, {});
    expect(candidates.map(({ block, receivedTrack }) => ({ block, receivedTrack }))).toEqual([
      { block: null, receivedTrack: { channel: "email", sentAt: null, what: "track" } },
      { block: null, receivedTrack: { channel: "email", sentAt: null, what: "track" } },
    ]);
    expect(
      await addRecipients(
        workspaceId,
        second.id,
        candidates.map((candidate) => candidate.contactId),
        userId,
      ),
    ).toEqual({ added: 2, skipped: 0 });

    const draft = await contactIn(workspaceId, { name: "Zed Example", email: "zed@example.com" });
    await addRecipients(workspaceId, campaignId, [draft], userId);
    const zed = (await byName())["Zed Example"];
    expect(await removeRecipient(await createWorkspace(), zed?.recipientId ?? "")).toBe(false);
    expect(await removeRecipient(workspaceId, zed?.recipientId ?? "")).toBe(true);
    expect((await byName())["Zed Example"]).toBeUndefined();
  });

  it("keeps opted-out contacts out, even after their draft was written", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    const ines = await contactIn(workspaceId, { name: "Ines Example", email: "ines@example.com" });
    await recordOptOut(workspaceId, ines, { source: "manual", actor: { kind: "user", userId } });

    expect(await addRecipients(workspaceId, campaignId, [mara, ines], userId)).toEqual({
      added: 1,
      skipped: 1,
    });
    const candidates = await listRecipientCandidates(workspaceId, campaignId, {});
    expect(candidates.find((candidate) => candidate.contactId === ines)?.block).toBe("opted_out");

    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    await recordOptOut(workspaceId, mara, {
      source: "unsubscribe_link",
      actor: { kind: "recipient" },
    });
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    expect(recipient?.notContactable).toBe("opted_out");
    expect(await approveMessages(workspaceId, campaignId, null, userId)).toEqual({ approved: 0 });
  });

  it("does not approve a message that is emptied while the approval waits", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    const ines = await contactIn(workspaceId, { name: "Ines Example", email: "ines@example.com" });
    await addRecipients(workspaceId, campaignId, [mara, ines], userId);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    const recipients = await listCampaignRecipients(workspaceId, campaignId);
    const hers = recipients.find((recipient) => recipient.contactId === mara)?.messageId ?? "";
    let approval: ReturnType<typeof approveMessages> | undefined;
    await db().transaction(async (tx) => {
      // What deleting the contact does to the message.
      await tx
        .update(message)
        .set({ toAddress: null, subject: null, body: null })
        .where(eq(message.id, hers));
      approval = approveMessages(workspaceId, campaignId, null, userId);
      await somethingWaits();
    });
    expect(await approval).toEqual({ approved: 1 });
    const after = await listCampaignRecipients(workspaceId, campaignId);
    expect(after.map((row) => [row.contactId === mara, row.state]).sort()).toEqual([
      [false, "queued"],
      [true, "draft"],
    ]);
  });

  it("moves many messages by the same rules, and only in their own workspace", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const ids = await peopleIn(workspaceId, 3);
    await addRecipients(workspaceId, campaignId, ids, userId);
    const [first = "", second = "", third = ""] = (
      await listCampaignRecipients(workspaceId, campaignId)
    ).map((recipient) => recipient.messageId);
    await cancelMessage(workspaceId, first, userId);
    const all = [third, first, second, second, randomUUID()];
    const move = (input: { event: MessageEvent; actor: TransitionActor; workspaceId?: string }) =>
      applyMessageTransitions(db(), {
        workspaceId,
        messageIds: all,
        actorUserId: userId,
        ...input,
      });

    expect(await move({ event: "approve", actor: "worker" })).toEqual(new Set());
    expect(
      await move({ event: "approve", actor: "user", workspaceId: await createWorkspace() }),
    ).toEqual(new Set());
    // The cancelled one stays as it is, and a message named twice moves once.
    expect(await move({ event: "approve", actor: "user" })).toEqual(new Set([second, third]));
    const log = await db()
      .select({ messageId: messageTransition.messageId, from: messageTransition.fromState })
      .from(messageTransition)
      .where(
        and(
          eq(messageTransition.workspaceId, workspaceId),
          eq(messageTransition.toState, "approved"),
        ),
      );
    expect(log).toHaveLength(2);
    expect(log.every((row) => row.from === "draft" && row.messageId !== first)).toBe(true);
  });

  it("applies transitions only through the state machine", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    await addRecipients(workspaceId, campaignId, [mara], userId);
    const [recipient] = await listCampaignRecipients(workspaceId, campaignId);
    const messageId = recipient?.messageId ?? "";

    expect(
      await applyMessageTransition(db(), {
        workspaceId,
        messageId,
        event: "approve",
        actor: "worker",
      }),
    ).toEqual({ ok: false, reason: "actor_not_allowed" });
    expect(
      await applyMessageTransition(db(), {
        workspaceId,
        messageId,
        event: "deliver",
        actor: "worker",
      }),
    ).toEqual({ ok: false, reason: "invalid_from_state" });
    expect(
      await applyMessageTransition(db(), {
        workspaceId: await createWorkspace(),
        messageId,
        event: "cancel",
        actor: "user",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("removing a recipient", () => {
  async function recipientIn(campaign: Awaited<ReturnType<typeof setup>>) {
    const { workspaceId, userId, campaignId } = campaign;
    const mara = await contactIn(workspaceId, { name: "Mara Example", email: "mara@example.com" });
    await addRecipients(workspaceId, campaignId, [mara], userId);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    const [row] = await listCampaignRecipients(workspaceId, campaignId);
    if (!row) throw new Error("no recipient");
    return { recipientId: row.recipientId, messageId: row.messageId };
  }

  async function work(
    workspaceId: string,
    messageId: string,
    events: readonly ("claim" | "deliver" | "fail" | "recover_stuck")[],
    reason?: string,
  ) {
    for (const event of events) {
      expect(
        await applyMessageTransition(db(), {
          workspaceId,
          messageId,
          event,
          actor: "worker",
          reason: event === "fail" ? reason : undefined,
        }),
      ).toMatchObject({ ok: true });
    }
  }

  async function removableIn(workspaceId: string, campaignId: string) {
    return (await listCampaignRecipients(workspaceId, campaignId)).map((row) => row.removable);
  }

  it.each(["draft", "cancelled"] as const)(
    "keeps a sent message, its link and its plays when the follow-up is %s",
    async (followUpState) => {
      const campaign = await setup();
      const { workspaceId, userId, campaignId } = campaign;
      const { recipientId, messageId } = await recipientIn(campaign);
      await approveMessages(workspaceId, campaignId, [messageId], userId);
      await work(workspaceId, messageId, ["claim", "deliver"]);
      const [link] = await db()
        .update(listenLink)
        .set({ plays: 2 })
        .where(eq(listenLink.campaignRecipientId, recipientId))
        .returning({ id: listenLink.id });
      if (!link) throw new Error("no link");
      await db()
        .insert(listenSession)
        .values({ id: randomUUID(), workspaceId, listenLinkId: link.id, listenedMs: 60_000 });
      const [followUp] = await db()
        .insert(message)
        .values({ workspaceId, campaignRecipientId: recipientId, kind: "follow_up" })
        .returning({ id: message.id });
      if (followUpState === "cancelled") {
        expect(await cancelMessage(workspaceId, followUp?.id ?? "", userId)).toBe(true);
      }

      expect(await removeRecipient(workspaceId, recipientId)).toBe(false);

      const rows = await listCampaignRecipients(workspaceId, campaignId);
      expect(rows.map(({ kind, state }) => [kind, state])).toEqual([
        ["initial", "sent"],
        ["follow_up", followUpState],
      ]);
      expect(rows.map((row) => row.removable)).toEqual([false, false]);
      expect(
        await db()
          .select({ plays: listenLink.plays, listenedMs: listenSession.listenedMs })
          .from(listenLink)
          .innerJoin(listenSession, eq(listenSession.listenLinkId, listenLink.id))
          .where(eq(listenLink.campaignRecipientId, recipientId)),
      ).toEqual([{ plays: 2, listenedMs: 60_000 }]);
    },
  );

  it("removes someone whose message was cancelled before it went out", async () => {
    const campaign = await setup();
    const { workspaceId, userId, campaignId } = campaign;
    const { recipientId, messageId } = await recipientIn(campaign);
    expect(await removableIn(workspaceId, campaignId)).toEqual([true]);
    await approveMessages(workspaceId, campaignId, [messageId], userId);
    expect(await removableIn(workspaceId, campaignId)).toEqual([false]);
    await cancelMessage(workspaceId, messageId, userId);

    expect(await removableIn(workspaceId, campaignId)).toEqual([true]);
    expect(await removeRecipient(await createWorkspace(), recipientId)).toBe(false);
    expect(await removeRecipient(workspaceId, recipientId)).toBe(true);
    expect(await listCampaignRecipients(workspaceId, campaignId)).toEqual([]);
  });

  it("keeps someone whose email may have arrived, also once it is a draft again", async () => {
    for (const events of [
      ["claim", "fail"],
      ["claim", "recover_stuck"],
    ] as const) {
      const campaign = await setup();
      const { workspaceId, userId, campaignId } = campaign;
      const { recipientId, messageId } = await recipientIn(campaign);
      await approveMessages(workspaceId, campaignId, [messageId], userId);
      await work(workspaceId, messageId, events, "delivery_unknown");
      expect(await removeRecipient(workspaceId, recipientId)).toBe(false);

      await reopenMessage(workspaceId, messageId, userId);
      expect(await removableIn(workspaceId, campaignId)).toEqual([false]);
      expect(await removeRecipient(workspaceId, recipientId)).toBe(false);
      await cancelMessage(workspaceId, messageId, userId);
      expect(await removeRecipient(workspaceId, recipientId)).toBe(false);
    }
  });

  it("removes someone whose email was refused, once it is a draft again", async () => {
    const campaign = await setup();
    const { workspaceId, userId, campaignId } = campaign;
    const { recipientId, messageId } = await recipientIn(campaign);
    await approveMessages(workspaceId, campaignId, [messageId], userId);
    await work(workspaceId, messageId, ["claim", "fail"], "recipient_rejected");
    expect(await removeRecipient(workspaceId, recipientId)).toBe(false);
    await reopenMessage(workspaceId, messageId, userId);
    expect(await removableIn(workspaceId, campaignId)).toEqual([true]);
    expect(await removeRecipient(workspaceId, recipientId)).toBe(true);
  });

  it("waits for a change to the message in progress, then follows its new state", async () => {
    const campaign = await setup();
    const { workspaceId, userId } = campaign;
    const { recipientId, messageId } = await recipientIn(campaign);
    let removal: Promise<boolean> | undefined;
    await db().transaction(async (tx) => {
      for (const event of ["approve", "queue", "claim"] as const) {
        expect(
          await applyMessageTransition(tx, {
            workspaceId,
            messageId,
            event,
            actor: event === "approve" ? "user" : "worker",
            actorUserId: event === "approve" ? userId : null,
          }),
        ).toMatchObject({ ok: true });
      }
      removal = removeRecipient(workspaceId, recipientId);
      await somethingWaits();
    });
    expect(await removal).toBe(false);
    expect(
      await db()
        .select({ state: message.state })
        .from(campaignRecipient)
        .innerJoin(message, eq(message.campaignRecipientId, campaignRecipient.id))
        .where(eq(campaignRecipient.id, recipientId)),
    ).toEqual([{ state: "sending" }]);
  });
});

describe("the composer's preview", () => {
  const settings = {
    appUrl: "https://music.example.com",
    optOutLine: "Not for you?\n{{unsubscribe_url}}",
    mailingAddress: "1 Sample Street",
  };

  it("shows each recipient exactly the message that saving writes", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const mara = await contactIn(workspaceId, {
      name: "Mara Example",
      alias: "DJ Mara",
      email: "mara@example.com",
    });
    const theo = await contactIn(workspaceId, {
      name: "Theo Example",
      soundcloudUrl: "theo-example",
    });
    await addRecipients(workspaceId, campaignId, [mara, theo], userId);
    const data = await getPreviewRows(workspaceId, campaignId);
    if (!data) throw new Error("no preview data");
    expect(data.recipients).toEqual([
      expect.objectContaining({ name: "Mara Example", alias: "DJ Mara", channel: "email" }),
      expect.objectContaining({ name: "Theo Example", alias: null, channel: "soundcloud" }),
    ]);

    const template = { ...TEMPLATE, subject: "For {{nickname}}" };
    await saveCampaignTemplate(workspaceId, campaignId, template);
    const saved = await listCampaignRecipients(workspaceId, campaignId);
    for (const recipient of data.recipients) {
      const stored = saved.find((row) => row.messageId === recipient.messageId);
      expect(
        previewMessage(
          template,
          recipient.channel,
          { recipient, artist: data.artist, track: data.track },
          settings,
        ),
      ).toEqual({
        ok: true,
        subject: stored?.subject,
        body: previewStoredBody(stored?.body ?? "", recipient.channel, settings),
      });
    }
  });

  it("keeps the text of messages that saving leaves alone, and never sends an address", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const contacts = await Promise.all(
      ["Ava", "Ben", "Cleo"].map((name) =>
        contactIn(workspaceId, {
          name: `${name} Example`,
          email: `${name.toLowerCase()}@example.com`,
        }),
      ),
    );
    await addRecipients(workspaceId, campaignId, contacts, userId);
    await saveCampaignTemplate(workspaceId, campaignId, TEMPLATE);
    const [ava, ben, cleo] = await listCampaignRecipients(workspaceId, campaignId);
    if (!ava || !ben || !cleo) throw new Error("expected three recipients");
    await saveMessageText(workspaceId, ava.messageId, {
      subject: "Only for Ava",
      body: "Hi Ava\n{{listen_link}}",
    });
    await approveMessages(workspaceId, campaignId, [ben.messageId], userId);
    await recordOptOut(workspaceId, cleo.contactId ?? "", {
      source: "manual",
      actor: { kind: "user", userId },
    });

    const data = await getPreviewRows(workspaceId, campaignId);
    expect(data?.recipients.map((row) => [row.name, row.kept, row.notContactable])).toEqual([
      [
        "Ava Example",
        { reason: "personal", subject: "Only for Ava", body: "Hi Ava\n{{listen_link}}" },
        null,
      ],
      ["Ben Example", { reason: "approved", subject: ben.subject, body: ben.body }, null],
      ["Cleo Example", null, "opted_out"],
    ]);
    expect(JSON.stringify(data)).not.toContain("@example.com");
  });

  it("is scoped to the workspace", async () => {
    const { campaignId } = await setup();
    expect(await getPreviewRows(await createWorkspace(), campaignId)).toBeNull();
  });

  it("gives the catalog line only to the people the catalog goes to", async () => {
    const { workspaceId, userId, campaignId } = await setup();
    const trackId = await createPlayableTrack(workspaceId, "Harbour Lights");
    const saved = await saveCatalogSettings(workspaceId, {
      inEmails: true,
      audience: "chosen",
      lists: ["warm"],
      tiers: [],
      words: { emailLine: "Hear the rest:" },
      tracks: [{ trackId, download: "off" }],
    });
    expect(saved).toEqual({ ok: true });
    const mara = await contactIn(workspaceId, {
      name: "Mara Example",
      email: "mara@example.com",
      tags: "Warm",
    });
    const theo = await contactIn(workspaceId, { name: "Theo Example", email: "theo@example.com" });
    await addRecipients(workspaceId, campaignId, [mara, theo], userId);
    // The catalog line comes from the service, which the composer reads.
    const data = await loadPreviewData(workspaceId, campaignId);
    expect(data?.recipients.map((row) => [row.name, row.catalogLine])).toEqual([
      ["Mara Example", "Hear the rest:"],
      ["Theo Example", null],
    ]);
    expect(data?.recipients[0]).not.toHaveProperty("contactId");
  });
});
