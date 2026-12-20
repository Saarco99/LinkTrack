import "server-only";
import { env } from "@/lib/env";
import {
  generateListenToken,
  hashListenToken,
  isListenTokenFormat,
  listenTokenMatches,
} from "@/server/crypto/tokens";
import {
  isReportLinkOpen,
  publicSupportLog,
  publicSupporters,
  reportLinkExpiresAt,
  reportPageUrl,
  summarizeTrackReport,
  type PublicSupportEntry,
  type PublicSupporter,
  type ReportLinkExpiry,
  type TrackReportMessage,
  type TrackReportSummary,
} from "@/server/domain/track-report";
import { getCampaignReport, type CampaignReport } from "@/server/repositories/campaign-report";
import { listSupportRows } from "@/server/repositories/support-log";
import {
  findReportLinkByTokenHash,
  getReportTrackHeader,
  insertReportLink,
  listSupportCredits,
  listTrackCampaignIds,
  type ReportTrackHeader,
} from "@/server/repositories/track-reports";
import { findNotContactable } from "./suppression";

export interface TrackReport {
  header: ReportTrackHeader;
  summary: TrackReportSummary;
  supportLog: PublicSupportEntry[];
  supporters: PublicSupporter[];
  /** People who gave feedback without agreeing to be named. */
  privateFeedback: number;
}

/**
 * A campaign's messages as this track's report counts them. Of a release,
 * only what happened on this track: its plays, its end and its "Will you play
 * it?". The release's one rating and comment say nothing about one track.
 */
function trackMessages(report: CampaignReport, trackId: string): TrackReportMessage[] {
  const { releaseTracks } = report;
  if (releaseTracks === null) {
    return report.messages.map((message) => ({
      personId: message.personId,
      state: message.state,
      opened: message.opened,
      wentToSoundCloud: message.wentToSoundCloud,
      plays: message.plays,
      completed: message.completed,
      gaveFeedback: message.gaveFeedback,
      replied: message.replied,
      bounceReason: message.bounceReason,
      feedbackRating: message.feedbackRating,
      feedbackWillPlay: message.feedbackWillPlay,
    }));
  }
  const stillOnRelease = releaseTracks.some((track) => track.id === trackId && !track.removed);
  return report.messages.flatMap((message) => {
    const heard = message.tracks.get(trackId);
    // Nobody knows who saw a track that left the release, only who used it.
    if (!heard && !stillOnRelease) return [];
    const willPlay = heard?.willPlay ?? null;
    return [
      {
        personId: message.personId,
        state: message.state,
        opened: message.opened,
        wentToSoundCloud: false,
        plays: heard?.plays ?? 0,
        completed: heard?.completed ?? false,
        gaveFeedback: willPlay !== null,
        replied: message.replied,
        bounceReason: message.bounceReason,
        feedbackRating: null,
        feedbackWillPlay: willPlay,
      },
    ];
  });
}

/**
 * Everything a shared report shows, and nothing more: counts from the
 * campaign report's own rows, and names and quotes only from people who
 * agreed to be credited and have not opted out since.
 */
export async function buildTrackReport(
  workspaceId: string,
  trackId: string,
): Promise<TrackReport | null> {
  const header = await getReportTrackHeader(workspaceId, trackId);
  if (!header) return null;

  const campaignIds = await listTrackCampaignIds(workspaceId, trackId);
  const [reports, credits, rows] = await Promise.all([
    Promise.all(campaignIds.map((campaignId) => getCampaignReport(workspaceId, campaignId))),
    listSupportCredits(workspaceId, trackId),
    listSupportRows(workspaceId, trackId),
  ]);
  const messages = reports.flatMap((report) =>
    report === null ? [] : trackMessages(report, trackId),
  );
  const summary = summarizeTrackReport(messages);

  const contactIds = credits.map((credit) => credit.contactId);
  const blocked = await findNotContactable(workspaceId, contactIds);
  // "Do not contact" is the artist's own flag; an opt-out is the person's wish.
  const allowed = credits.filter((credit) => blocked.get(credit.contactId) !== "opted_out");
  const supporters = publicSupporters(allowed);

  return {
    header,
    summary,
    supportLog: publicSupportLog(rows, allowed),
    supporters,
    privateFeedback: Math.max(0, summary.feedback - supporters.length),
  };
}

export type CreateReportLinkResult = { ok: true; url: string } | { ok: false };

/**
 * Makes a read-only report link. The plain token is returned once, inside the
 * URL, for the artist to copy; only its hash is stored, and it is never logged.
 */
export async function createReportLink(
  workspaceId: string,
  trackId: string,
  userId: string,
  input: { label?: string; expiry: ReportLinkExpiry },
  now: Date = new Date(),
): Promise<CreateReportLinkResult> {
  const { token, hash } = generateListenToken();
  const created = await insertReportLink(workspaceId, trackId, {
    tokenHash: hash,
    label: input.label ?? null,
    expiresAt: reportLinkExpiresAt(now, input.expiry),
    userId,
  });
  if (!created) return { ok: false };
  return { ok: true, url: reportPageUrl(env().APP_URL, token) };
}

/**
 * What a token opens. Malformed, unknown, revoked and expired tokens
 * all give null, and the page answers them all the same way (CLAUDE.md §10).
 * Report tokens have the listening tokens' form and strength, but live in
 * their own table: one kind never opens the other.
 */
export async function openReportLink(
  token: string,
  now: Date = new Date(),
): Promise<{ workspaceId: string; trackId: string } | null> {
  if (!isListenTokenFormat(token)) return null;
  const link = await findReportLinkByTokenHash(hashListenToken(token));
  if (!link || !listenTokenMatches(token, link.tokenHash)) return null;
  if (!isReportLinkOpen(link, now)) return null;
  return { workspaceId: link.workspaceId, trackId: link.trackId };
}

/** The report behind a token, or null for every link that is not open. */
export async function openTrackReport(
  token: string,
  now: Date = new Date(),
): Promise<TrackReport | null> {
  const link = await openReportLink(token, now);
  return link && buildTrackReport(link.workspaceId, link.trackId);
}
