import { z } from "zod";
import { summarizeCampaignReport, type CampaignReportOutcome } from "./campaign-report";
import type { WillPlay } from "./listening/feedback";
import type { SupportKind } from "./support-log";

const DAY_MS = 24 * 60 * 60 * 1000;

/** One delivered-or-not message for the track, as the campaign report sees it. */
export interface TrackReportMessage extends Omit<
  CampaignReportOutcome,
  // A shared report does not say how many people took a file.
  "canDownload" | "downloads"
> {
  /** The contact, or the campaign recipient once the contact is gone. */
  personId: string;
  feedbackRating: number | null;
  feedbackWillPlay: WillPlay | null;
}

export interface TrackReportSummary {
  /** People the track reached; someone sent it twice counts once. */
  sent: number;
  played: number;
  completed: number;
  feedback: number;
  /** People who answered "yes" to "Will you play it?". */
  willPlay: number;
  /** People who gave a rating; the average is over them. */
  rated: number;
  averageRating: number | null;
}

/**
 * The shareable report's numbers. A person who got the track on two channels
 * or in two campaigns is one person: their sent messages are merged first, so
 * "played" means "played at least once", and then the campaign report's own
 * summary counts them. Messages that never left are ignored, as there.
 */
export function summarizeTrackReport(messages: readonly TrackReportMessage[]): TrackReportSummary {
  const people = new Map<string, TrackReportMessage[]>();
  for (const message of messages) {
    if (message.state !== "sent") continue;
    const own = people.get(message.personId) ?? [];
    own.push(message);
    people.set(message.personId, own);
  }

  const merged: CampaignReportOutcome[] = [];
  let willPlay = 0;
  const ratings: number[] = [];
  for (const own of people.values()) {
    merged.push({
      state: "sent",
      opened: own.some((message) => message.opened),
      wentToSoundCloud: own.some((message) => message.wentToSoundCloud),
      plays: own.reduce((total, message) => total + message.plays, 0),
      completed: own.some((message) => message.completed),
      gaveFeedback: own.some((message) => message.gaveFeedback),
      replied: own.some((message) => message.replied),
      canDownload: false,
      downloads: 0,
      bounceReason: null,
    });
    if (own.some((message) => message.feedbackWillPlay === "yes")) willPlay += 1;
    const given = own.flatMap((message) =>
      message.feedbackRating === null ? [] : [message.feedbackRating],
    );
    if (given.length > 0) ratings.push(given.reduce((a, b) => a + b, 0) / given.length);
  }

  const counts = summarizeCampaignReport(merged);
  return {
    sent: counts.sent,
    played: counts.played,
    completed: counts.completed,
    feedback: counts.feedback,
    willPlay,
    rated: ratings.length,
    averageRating:
      ratings.length === 0
        ? null
        : Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10,
  };
}

/**
 * Feedback whose author ticked "Credit me in the artist's support list". Only
 * these rows may put a name or a quote on a shared report.
 */
export interface SupportCredit {
  contactId: string;
  creditName: string;
  comment: string | null;
  /** The question the comment answered; null when it is not known. */
  commentQuestion: string | null;
  rating: number | null;
  willPlay: WillPlay | null;
  updatedAt: Date;
}

export interface SupportLogRow {
  id: string;
  contactId: string | null;
  supporterName: string | null;
  kind: SupportKind;
  outlet: string | null;
  playedOn: string;
  url: string | null;
}

export interface PublicSupportEntry {
  kind: SupportKind;
  outlet: string | null;
  playedOn: string;
  /** Null without consent: the address itself can name the person. */
  url: string | null;
  /** The name the person chose to be credited as; null without their consent. */
  creditedName: string | null;
}

export interface PublicSupporter {
  name: string;
  quote: string | null;
  /** The question the quote answered: "Yes" alone could be read as anything. */
  question: string | null;
  rating: number | null;
  willPlay: WillPlay | null;
}

/** Each contact's most recent credit, newest first. */
function latestCredits(credits: readonly SupportCredit[]): SupportCredit[] {
  const byContact = new Map<string, SupportCredit>();
  for (const credit of credits) {
    const known = byContact.get(credit.contactId);
    if (!known || known.updatedAt.getTime() < credit.updatedAt.getTime()) {
      byContact.set(credit.contactId, credit);
    }
  }
  return [...byContact.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/**
 * The support log as a stranger may see it. A name appears only when that
 * contact agreed to be credited for this track, and then as the name they
 * chose. The link follows the same rule, because a SoundCloud or Mixcloud
 * address names its owner. Names the artist typed have no such consent; every
 * entry keeps where and when.
 */
export function publicSupportLog(
  entries: readonly SupportLogRow[],
  credits: readonly SupportCredit[],
): PublicSupportEntry[] {
  const named = new Map(
    latestCredits(credits).map((credit) => [credit.contactId, credit.creditName]),
  );
  return [...entries]
    .sort((a, b) => b.playedOn.localeCompare(a.playedOn))
    .map((entry) => {
      const creditedName = entry.contactId === null ? null : (named.get(entry.contactId) ?? null);
      return {
        kind: entry.kind,
        outlet: entry.outlet,
        playedOn: entry.playedOn,
        url: creditedName === null ? null : entry.url,
        creditedName,
      };
    });
}

/** The people who agreed to be credited, each once, with their own words. */
export function publicSupporters(credits: readonly SupportCredit[]): PublicSupporter[] {
  return latestCredits(credits).map((credit) => {
    const quote = credit.comment?.trim() ?? "";
    return {
      name: credit.creditName,
      quote: quote === "" ? null : quote,
      question: quote === "" ? null : credit.commentQuestion,
      rating: credit.rating,
      willPlay: credit.willPlay,
    };
  });
}

export const REPORT_LINK_EXPIRY = ["never", "7", "30", "90"] as const;
export type ReportLinkExpiry = (typeof REPORT_LINK_EXPIRY)[number];

export const REPORT_LINK_FIELDS = ["label", "expiry"] as const;

export const reportLinkInputSchema = z.object({
  /** Only the artist sees it, to tell their links apart. */
  label: z.string().max(100, { error: "tooLong" }).optional(),
  expiry: z.enum(REPORT_LINK_EXPIRY, { error: "invalidChoice" }).default("never"),
});

export function reportLinkExpiresAt(now: Date, expiry: ReportLinkExpiry): Date | null {
  return expiry === "never" ? null : new Date(now.getTime() + Number(expiry) * DAY_MS);
}

/** Every closed case gets the same answer on the page (CLAUDE.md §10). */
export function isReportLinkOpen(
  link: { revokedAt: Date | null; expiresAt: Date | null },
  now: Date,
): boolean {
  return (
    link.revokedAt === null && (link.expiresAt === null || link.expiresAt.getTime() > now.getTime())
  );
}

/** Shared reports live apart from listening pages, under /r/ (see src/proxy.ts). */
export function reportPageUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/+$/, "")}/r/${token}`;
}
