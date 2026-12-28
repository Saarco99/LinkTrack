/*
 * What a new campaign starts with, so an artist who always sends the same way
 * only picks a track. Free of imports with side effects: the form uses it in
 * the browser too.
 */
import { campaignLimits } from "./campaigns";

/** The choices of a campaign that carry over to the next one. */
export interface StartSettings {
  channelAccountId: string | null;
  linkExpiryDays: number;
  allowDownload: boolean;
  feedbackBeforeDownload: boolean;
  playLimit: number | null;
}

/** A preset has no say in the last two, so those come from the last campaign. */
export type PresetSettings = Omit<StartSettings, "feedbackBeforeDownload" | "playLimit">;

/**
 * A first campaign. Downloads are off until the artist turns them on
 * themselves (CLAUDE.md §2.3): nobody has chosen anything yet.
 */
export const FIRST_CAMPAIGN: StartSettings = {
  channelAccountId: null,
  linkExpiryDays: 30,
  allowDownload: false,
  feedbackBeforeDownload: false,
  playLimit: null,
};

/** How long after its track an automatic draft may come: several presets with long lists take a while. */
const AUTOMATIC_WITHIN_MS = 5 * 60_000;

/**
 * Whether a campaign may be one that a preset drafted by itself for a new
 * track. Since #214 those have no creator; older ones look like the artist's
 * own. They came right after the track was added and are named "track: preset".
 * A preset the artist pressed that fast looks the same, so this says "may".
 */
export function mayBeAutomaticDraft(campaign: {
  name: string;
  createdAt: Date;
  /** Null for a release: a new release drafts nothing. */
  trackCreatedAt: Date | null;
}): boolean {
  if (campaign.trackCreatedAt === null) return false;
  const after = campaign.createdAt.getTime() - campaign.trackCreatedAt.getTime();
  if (after > AUTOMATIC_WITHIN_MS) return false;
  // A long title was cut before the preset's name.
  return campaign.name.includes(": ") || campaign.name.length >= campaignLimits.name;
}

/**
 * The settings a campaign opens with: the picked preset's, else those of the
 * artist's last campaign, else a first campaign's. `accountIds` are the email
 * accounts that exist now: a remembered one may be gone, and then the first
 * takes its place. A preset saved without one uses the first as well.
 */
export function startSettings({
  last,
  preset,
  accountIds,
}: {
  last: StartSettings | null;
  preset?: PresetSettings | null;
  accountIds: readonly string[];
}): StartSettings {
  const from = last ?? FIRST_CAMPAIGN;
  const chosen = preset ?? from;
  const known =
    chosen.channelAccountId !== null && accountIds.includes(chosen.channelAccountId)
      ? chosen.channelAccountId
      : null;
  return {
    channelAccountId: known ?? accountIds[0] ?? null,
    linkExpiryDays: chosen.linkExpiryDays,
    allowDownload: chosen.allowDownload,
    feedbackBeforeDownload: from.feedbackBeforeDownload,
    playLimit: from.playLimit,
  };
}

/**
 * The name a campaign gets from its track or release, and from its preset, so
 * two campaigns with the same track can be told apart. Cut to what fits, never
 * through the middle of an emoji.
 */
export function campaignNameFrom(title: string, presetName: string | null = null): string {
  const full = (presetName === null ? title : `${title}: ${presetName}`).trim();
  if (full.length <= campaignLimits.name) return full;
  const cut = full.slice(0, campaignLimits.name - 1).replace(/[\uD800-\uDBFF]$/, "");
  return `${cut.trimEnd()}…`;
}

/**
 * Whether the name follows the picked track: the artist left it empty, or as
 * LinkTrack filled it in (`filled`). Anything else they typed is theirs.
 */
export function nameFollowsPick(name: string, filled: string): boolean {
  return name.trim() === "" || name.trim() === filled.trim();
}
