import "server-only";
import { and, arrayContains, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaignPreset, channelAccount, contact, release, track } from "@/server/db/schema";
import type { CampaignSubject } from "@/server/domain/campaign-subject";
import type { CampaignPresetInput } from "@/server/domain/campaigns";
import {
  addRecipients,
  createCampaign,
  keepRefusedTemplate,
  saveCampaignTemplate,
} from "./campaigns";
import { firstAccountId } from "./channel-accounts";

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

export type DraftFromPresetResult =
  | {
      ok: true;
      campaignId: string;
      added: number;
      skipped: number;
      /** The preset's message did not pass for this subject; it waits on the message step. */
      messageRefused: boolean;
    }
  | { ok: false; error: "not_found" | "no_account" };

/** The title the campaign is named after; a track's with its version. */
async function subjectName(workspaceId: string, subject: CampaignSubject): Promise<string | null> {
  if (subject.releaseId !== undefined) {
    const [row] = await db()
      .select({ title: release.title })
      .from(release)
      .where(and(eq(release.workspaceId, workspaceId), eq(release.id, subject.releaseId)));
    return row?.title ?? null;
  }
  const [row] = await db()
    .select({ title: track.title, version: track.version })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, subject.trackId)));
  if (!row) return null;
  return row.version ? `${row.title} (${row.version})` : row.title;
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
): Promise<DraftFromPresetResult> {
  const preset = await getPreset(workspaceId, presetId);
  if (!preset) return { ok: false, error: "not_found" };
  const title = await subjectName(workspaceId, subject);
  if (title === null) return { ok: false, error: "not_found" };
  const created = await createCampaign(
    workspaceId,
    {
      name: `${title}: ${preset.name}`.slice(0, 120),
      ...subject,
      // Saved before the artist connected email: it sends from the account they have now.
      channelAccountId: preset.channelAccountId ?? (await firstAccountId(db(), workspaceId)),
      linkExpiryDays: preset.linkExpiryDays,
      allowDownload: preset.allowDownload,
    },
    actorUserId,
  );
  if (!created.ok) {
    return { ok: false, error: created.field === "trackId" ? "not_found" : "no_account" };
  }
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
    const result = await draftCampaignFromPreset(workspaceId, preset.id, { trackId }, actorUserId);
    if (result.ok) drafted.push(result.campaignId);
  }
  return drafted;
}
