import "server-only";
import { and, arrayContains, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaignPreset, campaignRecipient, channelAccount, contact } from "@/server/db/schema";
import { campaignNameFrom, startSettings } from "@/server/domain/campaign-start";
import type { CampaignSubject } from "@/server/domain/campaign-subject";
import type { CampaignPresetInput, CampaignSettings } from "@/server/domain/campaigns";
import { subjectName } from "./campaign-subject";
import {
  addRecipients,
  createCampaign,
  getCampaign,
  getLastCampaignSettings,
  keepRefusedTemplate,
  saveCampaignTemplate,
} from "./campaigns";
import { firstAccountId } from "./channel-accounts";
import { listContactLists } from "./contact-lists";

export interface PresetSummary {
  id: string;
  name: string;
  listName: string | null;
  accountFromEmail: string | null;
  autoDraftOnNewTrack: boolean;
}

export interface PresetDetails extends PresetSummary {
  channelAccountId: string | null;
  subjectTemplate: string;
  bodyTemplate: string;
  linkExpiryDays: number;
  allowDownload: boolean;
}

const columns = {
  id: campaignPreset.id,
  name: campaignPreset.name,
  listName: campaignPreset.listName,
  accountFromEmail: channelAccount.fromEmail,
  autoDraftOnNewTrack: campaignPreset.autoDraftOnNewTrack,
  channelAccountId: campaignPreset.channelAccountId,
  subjectTemplate: campaignPreset.subjectTemplate,
  bodyTemplate: campaignPreset.bodyTemplate,
  linkExpiryDays: campaignPreset.linkExpiryDays,
  allowDownload: campaignPreset.allowDownload,
};

function selectPresets(workspaceId: string) {
  return db()
    .select(columns)
    .from(campaignPreset)
    .leftJoin(
      channelAccount,
      and(
        eq(channelAccount.workspaceId, campaignPreset.workspaceId),
        eq(channelAccount.id, campaignPreset.channelAccountId),
      ),
    )
    .where(eq(campaignPreset.workspaceId, workspaceId))
    .$dynamic();
}

export async function listPresets(workspaceId: string): Promise<PresetDetails[]> {
  return selectPresets(workspaceId).orderBy(asc(campaignPreset.name));
}

export async function getPreset(
  workspaceId: string,
  presetId: string,
): Promise<PresetDetails | null> {
  const [row] = await selectPresets(workspaceId).where(
    and(eq(campaignPreset.workspaceId, workspaceId), eq(campaignPreset.id, presetId)),
  );
  return row ?? null;
}

export type SavePresetResult =
  { ok: true; id: string } | { ok: false; error: "not_found" | "channelAccountId" };

/** Creates a preset (`presetId` null) or replaces one. */
export async function savePreset(
  workspaceId: string,
  presetId: string | null,
  input: CampaignPresetInput,
): Promise<SavePresetResult> {
  const database = db();
  if (input.channelAccountId !== null) {
    const [account] = await database
      .select({ id: channelAccount.id })
      .from(channelAccount)
      .where(
        and(
          eq(channelAccount.workspaceId, workspaceId),
          eq(channelAccount.id, input.channelAccountId),
        ),
      );
    if (!account) return { ok: false, error: "channelAccountId" };
  }
  const values = {
    name: input.name,
    listName: input.listName?.trim().toLowerCase() || null,
    channelAccountId: input.channelAccountId,
    subjectTemplate: input.subject,
    bodyTemplate: input.body,
    linkExpiryDays: input.linkExpiryDays,
    allowDownload: input.allowDownload,
    autoDraftOnNewTrack: input.autoDraftOnNewTrack,
  };
  if (presetId === null) {
    const [created] = await database
      .insert(campaignPreset)
      .values({ workspaceId, ...values })
      .returning({ id: campaignPreset.id });
    if (!created) throw new Error("preset insert returned no row");
    return { ok: true, id: created.id };
  }
  const [updated] = await database
    .update(campaignPreset)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(campaignPreset.workspaceId, workspaceId), eq(campaignPreset.id, presetId)))
    .returning({ id: campaignPreset.id });
  return updated ? { ok: true, id: updated.id } : { ok: false, error: "not_found" };
}

export async function deletePreset(workspaceId: string, presetId: string): Promise<boolean> {
  const deleted = await db()
    .delete(campaignPreset)
    .where(and(eq(campaignPreset.workspaceId, workspaceId), eq(campaignPreset.id, presetId)))
    .returning({ id: campaignPreset.id });
  return deleted.length > 0;
}

export type PresetStart = Pick<
  PresetDetails,
  | "listName"
  | "channelAccountId"
  | "subjectTemplate"
  | "bodyTemplate"
  | "linkExpiryDays"
  | "allowDownload"
>;

/**
 * The list whose people are exactly those in the campaign, if there is one. A
 * looser match could reach people the artist never picked.
 */
export async function listOfCampaign(
  workspaceId: string,
  campaignId: string,
): Promise<string | null> {
  const [people, lists] = await Promise.all([
    db()
      .selectDistinctOn([contact.id], { tags: contact.tags })
      .from(campaignRecipient)
      .innerJoin(
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
          isNull(contact.archivedAt),
        ),
      )
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.campaignId, campaignId),
        ),
      ),
    listContactLists(workspaceId),
  ]);
  const list = lists.find(
    ({ name, members }) =>
      members === people.length && people.every(({ tags }) => tags.includes(name)),
  );
  return list?.name ?? null;
}

/** What a preset made from this campaign starts with; null for sample data or without a message. */
export async function presetStartFrom(
  workspaceId: string,
  campaignId: string,
): Promise<PresetStart | null> {
  const [source, listName] = await Promise.all([
    getCampaign(workspaceId, campaignId),
    listOfCampaign(workspaceId, campaignId),
  ]);
  if (!source || source.isSample || source.subjectTemplate === null) return null;
  return {
    listName,
    channelAccountId: source.channelAccountId,
    subjectTemplate: source.subjectTemplate,
    bodyTemplate: source.bodyTemplate,
    linkExpiryDays: source.linkExpiryDays,
    allowDownload: source.allowDownload,
  };
}

export type DraftFromPresetResult =
  | {
      ok: true;
      campaignId: string;
      added: number;
      skipped: number;
      /** The preset's message did not pass for this subject; it waits on the message step. */
      messageRefused: boolean;
    }
  /** `not_found` is the preset; the other two are what the campaign was to use. */
  | { ok: false; error: "not_found" | "trackId" | "channelAccountId" };

export interface PresetDraftOptions {
  /** The settings and name the artist saw in the form, instead of the preset's own. */
  settings?: Omit<CampaignSettings, "trackId">;
  /** Made by LinkTrack for a new track: nobody pressed anything. */
  automatic?: boolean;
}

/**
 * What a campaign gets when the artist does not see the form. A preset does
 * not hold "feedback first" and the play limit, so those follow the artist's
 * last campaign: a preset must not quietly drop a limit they always set.
 */
async function ownSettings(workspaceId: string, preset: PresetDetails, title: string) {
  const [last, firstAccount] = await Promise.all([
    getLastCampaignSettings(workspaceId),
    // Saved before the artist connected email: it sends from the account they have now.
    firstAccountId(db(), workspaceId),
  ]);
  return {
    ...startSettings({
      last,
      preset,
      accountIds: [firstAccount, preset.channelAccountId].filter((id) => id !== null),
    }),
    name: campaignNameFrom(title, preset.name),
  };
}

/**
 * Builds a whole campaign from a preset: settings, the message, and everyone
 * on the preset's list who may receive the track or release, each with a drafted
 * message. Nothing is approved or sent: the artist reviews it first.
 */
export async function draftCampaignFromPreset(
  workspaceId: string,
  presetId: string,
  subject: CampaignSubject,
  actorUserId: string,
  { settings, automatic = false }: PresetDraftOptions = {},
): Promise<DraftFromPresetResult> {
  const preset = await getPreset(workspaceId, presetId);
  if (!preset) return { ok: false, error: "not_found" };
  const title = await subjectName(workspaceId, subject);
  if (title === null) return { ok: false, error: "trackId" };
  const created = await createCampaign(
    workspaceId,
    {
      ...(settings ?? (await ownSettings(workspaceId, preset, title))),
      ...subject,
    },
    automatic ? null : actorUserId,
  );
  if (!created.ok) return { ok: false, error: created.field };
  // The template first, so every recipient added below gets a drafted message.
  const template = { subject: preset.subjectTemplate, body: preset.bodyTemplate };
  const saved = await saveCampaignTemplate(workspaceId, created.id, template);
  // A track's preset used on a release can name a track's own field. Its words
  // stay, so the message step shows what to take out instead of a blank message.
  if (!saved.ok) await keepRefusedTemplate(workspaceId, created.id, template);
  let added = 0;
  let skipped = 0;
  if (preset.listName) {
    const members = await db()
      .select({ id: contact.id })
      .from(contact)
      .where(
        and(
          eq(contact.workspaceId, workspaceId),
          isNull(contact.archivedAt),
          arrayContains(contact.tags, [preset.listName]),
        ),
      );
    ({ added, skipped } = await addRecipients(
      workspaceId,
      created.id,
      members.map((member) => member.id),
      actorUserId,
    ));
  }
  return { ok: true, campaignId: created.id, added, skipped, messageRefused: !saved.ok };
}

/** The new-track automation: one drafted campaign per preset that asks for it. */
export async function draftCampaignsForNewTrack(
  workspaceId: string,
  trackId: string,
  actorUserId: string,
): Promise<string[]> {
  const presets = await db()
    .select({ id: campaignPreset.id })
    .from(campaignPreset)
    .where(
      and(
        eq(campaignPreset.workspaceId, workspaceId),
        eq(campaignPreset.autoDraftOnNewTrack, true),
      ),
    )
    .orderBy(asc(campaignPreset.name));
  const drafted: string[] = [];
  for (const preset of presets) {
    const result = await draftCampaignFromPreset(workspaceId, preset.id, { trackId }, actorUserId, {
      automatic: true,
    });
    if (result.ok) drafted.push(result.campaignId);
  }
  return drafted;
}
