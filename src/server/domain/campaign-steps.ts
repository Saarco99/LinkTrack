/** The steps of a campaign, in the order the artist takes them. */
export const CAMPAIGN_STEPS = ["details", "recipients", "message", "review"] as const;
export type CampaignStep = (typeof CAMPAIGN_STEPS)[number];
/** The steps with a page of their own once the campaign exists. */
export const OPEN_STEPS = ["recipients", "message", "review"] as const;
export type OpenStep = (typeof OPEN_STEPS)[number];

export interface CampaignProgress {
  /** People in the campaign, follow-ups not counted. */
  recipients: number;
  messageWritten: boolean;
  /** Messages the artist still has to approve. */
  drafts: number;
}

/** What the step bar ticks off. A campaign that exists has its details. */
export function stepsDone(progress: CampaignProgress): Record<CampaignStep, boolean> {
  const recipients = progress.recipients > 0;
  return {
    details: true,
    recipients,
    message: progress.messageWritten,
    review: recipients && progress.messageWritten && progress.drafts === 0,
  };
}

/** What the step before just saved, told on the page the artist lands on. */
export type StepNotice =
  | { kind: "created" }
  | { kind: "added"; added: number; skipped: number }
  | { kind: "message"; updated: number; kept: number };

/** The query parameters that carry a notice; the page takes them off again once shown. */
export const STEP_NOTICE_PARAMS = ["saved", "added", "skipped", "updated", "kept"] as const;

export function stepNoticeParams(notice: StepNotice): Record<string, string> {
  switch (notice.kind) {
    case "created":
      return { saved: "details" };
    case "added":
      return { saved: "people", added: String(notice.added), skipped: String(notice.skipped) };
    case "message":
      return { saved: "message", updated: String(notice.updated), kept: String(notice.kept) };
  }
}

type Query = Record<string, string | string[] | undefined>;

/** Reads a notice back; anything that is not a plain count makes it no notice. */
export function parseStepNotice(query: Query): StepNotice | null {
  const count = (name: string): number | null => {
    const value = query[name];
    return typeof value === "string" && /^\d{1,6}$/.test(value) ? Number(value) : null;
  };
  switch (query.saved) {
    case "details":
      return { kind: "created" };
    case "people": {
      const [added, skipped] = [count("added"), count("skipped")];
      return added === null || skipped === null ? null : { kind: "added", added, skipped };
    }
    case "message": {
      const [updated, kept] = [count("updated"), count("kept")];
      return updated === null || kept === null ? null : { kind: "message", updated, kept };
    }
    default:
      return null;
  }
}
