import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createChannelAccount, createWorkspace } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { contact, track, user } from "@/server/db/schema";
import { parseContactInput } from "@/server/domain/contacts/contact-input";
import { saveArtistProfile } from "./artist-profile";
import {
  deletePreset,
  draftCampaignFromPreset,
  draftCampaignsForNewTrack,
  listPresets,
  presetStartFrom,
  savePreset,
} from "./campaign-presets";
import {
  addRecipients,
  createCampaign,
  getCampaign,
  getLastCampaignSettings,
  listCampaignRecipients,
  saveCampaignTemplate,
} from "./campaigns";
import { createContact } from "./contacts";

// Fictional people and example.com addresses only (CLAUDE.md §9).

async function setup({ connected = true } = {}) {
  const workspaceId = await createWorkspace();
  const [owner] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email: `owner-${randomUUID()}@example.com` })
    .returning({ id: user.id });
  if (!owner) throw new Error("no user");
  await saveArtistProfile(workspaceId, {
    displayName: "Nova Lights",
    bio: undefined,
    signature: undefined,
    links: {},
  });
  const [trackRow] = await db()
    .insert(track)
    .values({ workspaceId, title: "Night Drive", version: "Extended Mix" })
    .returning({ id: track.id });
  if (!trackRow) throw new Error("no track");
  const accountId = connected
    ? await createChannelAccount(workspaceId, "unused-in-these-tests")
    : null;
  for (const [name, tags] of [
    ["Mara Example", ["techno djs"]],
    ["Ines Example", ["techno djs", "labels"]],
    ["Theo Example", ["labels"]],
  ] as const) {
    const parsed = parseContactInput({
      name,
      email: `${name.split(" ")[0]?.toLowerCase()}@example.com`,
      tags: [...tags],
    });
    if (!parsed.ok) throw new Error("bad contact");
    await createContact(workspaceId, parsed.contact);
  }
  return { workspaceId, userId: owner.id, trackId: trackRow.id, accountId };
}

const preset = (accountId: string | null, overrides: object = {}) => ({
  name: "Techno DJs",
  listName: "techno djs",
  channelAccountId: accountId,
  subject: "{{track}} for {{nickname}}",
  body: "Hey {{nickname}},\n{{listen_link}}\n{{artist}}",
  linkExpiryDays: 14,
  allowDownload: false,
  autoDraftOnNewTrack: false,
  ...overrides,
});

describe("campaign presets", () => {
  it("drafts a whole campaign from a preset, approving nothing", async () => {
    const { workspaceId, userId, trackId, accountId } = await setup();
    const saved = await savePreset(workspaceId, null, preset(accountId));
    if (!saved.ok) throw new Error(saved.error);

    const drafted = await draftCampaignFromPreset(workspaceId, saved.id, { trackId }, userId);
    if (!drafted.ok) throw new Error(drafted.error);
    expect(drafted).toMatchObject({ added: 2, skipped: 0 });
    expect(await getCampaign(workspaceId, drafted.campaignId)).toMatchObject({
      name: "Night Drive (Extended Mix): Techno DJs",
      linkExpiryDays: 14,
      subjectTemplate: "{{track}} for {{nickname}}",
    });
    const recipients = await listCampaignRecipients(workspaceId, drafted.campaignId);
    expect(recipients.map((row) => [row.name, row.state, row.subject])).toEqual([
      ["Ines Example", "draft", "Night Drive (Extended Mix) for Ines"],
      ["Mara Example", "draft", "Night Drive (Extended Mix) for Mara"],
    ]);
  });

  it("drafts campaigns for a new track only from presets that ask for it", async () => {
    const { workspaceId, userId, trackId, accountId } = await setup();
    await savePreset(workspaceId, null, preset(accountId, { autoDraftOnNewTrack: true }));
    await savePreset(
      workspaceId,
      null,
      preset(accountId, { name: "Labels", listName: "labels", autoDraftOnNewTrack: false }),
    );
    const drafted = await draftCampaignsForNewTrack(workspaceId, trackId, userId);
    expect(drafted).toHaveLength(1);
    expect((await getCampaign(workspaceId, drafted[0] ?? ""))?.name).toContain("Techno DJs");
  });

  it("works without an email account, and takes the account connected later", async () => {
    const { workspaceId, userId, trackId } = await setup({ connected: false });
    const parsed = parseContactInput({
      name: "Kai Example",
      instagramHandle: "kai.example",
      tags: ["techno djs"],
    });
    if (!parsed.ok) throw new Error("bad contact");
    await createContact(workspaceId, parsed.contact);
    const saved = await savePreset(workspaceId, null, preset(null));
    if (!saved.ok) throw new Error(saved.error);

    // The two people who only have an email address cannot be reached yet.
    const byHand = await draftCampaignFromPreset(workspaceId, saved.id, { trackId }, userId);
    if (!byHand.ok) throw new Error(byHand.error);
    expect(byHand).toMatchObject({ added: 1, skipped: 2 });
    expect(await getCampaign(workspaceId, byHand.campaignId)).toMatchObject({
      channelAccountId: null,
    });

    const accountId = await createChannelAccount(workspaceId, "unused-in-these-tests");
    const later = await draftCampaignFromPreset(workspaceId, saved.id, { trackId }, userId);
    if (!later.ok) throw new Error(later.error);
    expect(later).toMatchObject({ added: 3, skipped: 0 });
    expect(await getCampaign(workspaceId, later.campaignId)).toMatchObject({
      channelAccountId: accountId,
    });
  });

  it("takes what a preset does not hold from the artist's last campaign", async () => {
    const { workspaceId, userId, trackId, accountId } = await setup();
    const settings = {
      name: "Promo",
      trackId,
      channelAccountId: accountId,
      linkExpiryDays: 60,
      allowDownload: true,
      feedbackBeforeDownload: true,
      playLimit: 2,
    };
    expect((await createCampaign(workspaceId, settings, userId)).ok).toBe(true);
    const saved = await savePreset(workspaceId, null, preset(accountId));
    if (!saved.ok) throw new Error(saved.error);
    const drafted = await draftCampaignFromPreset(workspaceId, saved.id, { trackId }, userId);
    if (!drafted.ok) throw new Error(drafted.error);
    expect(await getCampaign(workspaceId, drafted.campaignId)).toMatchObject({
      linkExpiryDays: 14,
      allowDownload: false,
      feedbackBeforeDownload: true,
      playLimit: 2,
    });
    // The artist pressed it, so the next campaign starts with its settings.
    expect(await getLastCampaignSettings(workspaceId)).toMatchObject({
      campaignId: drafted.campaignId,
    });
  });

  it("uses the settings and the name from the form when there is one", async () => {
    const { workspaceId, userId, trackId, accountId } = await setup();
    const saved = await savePreset(workspaceId, null, preset(accountId));
    if (!saved.ok) throw new Error(saved.error);
    const settings = {
      name: "My own name",
      channelAccountId: accountId,
      linkExpiryDays: 3,
      allowDownload: true,
      feedbackBeforeDownload: false,
      playLimit: 1,
    };
    const drafted = await draftCampaignFromPreset(workspaceId, saved.id, { trackId }, userId, {
      settings,
    });
    if (!drafted.ok) throw new Error(drafted.error);
    expect(await getCampaign(workspaceId, drafted.campaignId)).toMatchObject(settings);
    expect(await listCampaignRecipients(workspaceId, drafted.campaignId)).toHaveLength(2);

    const gone = { trackId: randomUUID() };
    expect(await draftCampaignFromPreset(workspaceId, saved.id, gone, userId)).toEqual({
      ok: false,
      error: "trackId",
    });
    const other = { settings: { ...settings, channelAccountId: randomUUID() } };
    expect(
      await draftCampaignFromPreset(workspaceId, saved.id, { trackId }, userId, other),
    ).toEqual({ ok: false, error: "channelAccountId" });
  });

  it("does not take an automatic draft for the artist's own choice", async () => {
    const { workspaceId, userId, trackId, accountId } = await setup();
    await savePreset(
      workspaceId,
      null,
      preset(accountId, { allowDownload: true, autoDraftOnNewTrack: true }),
    );
    expect(await draftCampaignsForNewTrack(workspaceId, trackId, userId)).toHaveLength(1);
    expect(await getLastCampaignSettings(workspaceId)).toBeNull();
  });

  it("starts a preset from a campaign, with a list only when it went to exactly those people", async () => {
    const { workspaceId, userId, trackId, accountId } = await setup();
    const start = async (listName: string | null) => {
      const created = await createCampaign(
        workspaceId,
        {
          name: "Promo",
          trackId,
          channelAccountId: accountId,
          linkExpiryDays: 21,
          allowDownload: true,
        },
        userId,
      );
      if (!created.ok) throw new Error(created.field);
      const people = await db().select().from(contact).where(eq(contact.workspaceId, workspaceId));
      const picked = people.filter(({ tags }) => listName === null || tags.includes(listName));
      await addRecipients(
        workspaceId,
        created.id,
        picked.map(({ id }) => id),
        userId,
      );
      return created.id;
    };
    const onList = await start("labels");
    expect(await presetStartFrom(workspaceId, onList)).toBeNull(); // No message yet.
    const text = { subject: "For {{first_name}}", body: "Hi\n{{listen_link}}" };
    expect((await saveCampaignTemplate(workspaceId, onList, text)).ok).toBe(true);
    expect(await presetStartFrom(workspaceId, onList)).toEqual({
      listName: "labels",
      channelAccountId: accountId,
      subjectTemplate: text.subject,
      bodyTemplate: text.body,
      linkExpiryDays: 21,
      allowDownload: true,
    });
    expect(await presetStartFrom(await createWorkspace(), onList)).toBeNull();

    const everyone = await start(null);
    expect((await saveCampaignTemplate(workspaceId, everyone, text)).ok).toBe(true);
    expect((await presetStartFrom(workspaceId, everyone))?.listName).toBeNull();
  });

  it("keeps presets inside their workspace", async () => {
    const { workspaceId, userId, trackId, accountId } = await setup();
    const other = await createWorkspace();
    expect(await savePreset(other, null, preset(accountId))).toEqual({
      ok: false,
      error: "channelAccountId",
    });
    const saved = await savePreset(workspaceId, null, preset(accountId));
    if (!saved.ok) throw new Error(saved.error);
    expect(await draftCampaignFromPreset(other, saved.id, { trackId }, userId)).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await deletePreset(other, saved.id)).toBe(false);
    expect((await listPresets(workspaceId)).map((row) => row.name)).toEqual(["Techno DJs"]);
    expect(await deletePreset(workspaceId, saved.id)).toBe(true);
    expect(await db().select().from(track).where(eq(track.id, trackId))).toHaveLength(1);
  });
});
