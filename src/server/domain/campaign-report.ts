import type { BounceReason } from "./bounces";
import type { MessageState } from "./message-state";

export interface CampaignReportOutcome {
  state: MessageState;
  opened: boolean;
  /** Pressed the SoundCloud link: part of "opened", never of "played". */
  wentToSoundCloud: boolean;
  plays: number;
  completed: boolean;
  gaveFeedback: boolean;
  replied: boolean;
  /** Their link lets them download; someone who did may have lost that since. */
  canDownload: boolean;
  downloads: number;
  bounceReason: BounceReason | null;
}

export interface CampaignReportSummary {
  sent: number;
  opened: number;
  wentToSoundCloud: number;
  played: number;
  completed: number;
  feedback: number;
  replied: number;
  /** Null when nobody could download: a 0 would read as "nobody wanted it". */
  downloaded: number | null;
  /**
   * Emails that came back undelivered, refused at once (failed) or reported
   * later (still counted as sent: they did leave).
   */
  bounced: number;
}

export function summarizeCampaignReport(
  messages: readonly CampaignReportOutcome[],
): CampaignReportSummary {
  const sent = messages.filter((message) => message.state === "sent");
  return {
    sent: sent.length,
    opened: sent.filter((message) => message.opened).length,
    wentToSoundCloud: sent.filter((message) => message.wentToSoundCloud).length,
    played: sent.filter((message) => message.plays > 0).length,
    completed: sent.filter((message) => message.completed).length,
    feedback: sent.filter((message) => message.gaveFeedback).length,
    replied: sent.filter((message) => message.replied).length,
    downloaded: sent.some((message) => message.canDownload || message.downloads > 0)
      ? sent.filter((message) => message.downloads > 0).length
      : null,
    bounced: messages.filter((message) => message.bounceReason !== null).length,
  };
}

function csvCell(value: string): string {
  // Contact names and campaign titles may be interpreted as spreadsheet formulas.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function campaignReportCsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
) {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
