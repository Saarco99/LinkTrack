export interface SentStatsInput {
  sentLast7Days: number;
  sentLast30Days: number;
  /** Campaign recipients with at least one sent message: the base of every rate. */
  sentRecipients: number;
  opened: number;
  played: number;
  completed: number;
  feedback: number;
  replied: number;
  accounts: readonly { dailyCap: number; usedInWindow: number }[];
}

export interface SentStats {
  sentLast7Days: number;
  sentLast30Days: number;
  openRate: number;
  playRate: number;
  completionRate: number;
  feedbackRate: number;
  replyRate: number;
  emailsLeftToday: number;
}

function rate(count: number, total: number): number {
  return total === 0 ? 0 : Math.round((count / total) * 100);
}

export function computeSentStats(input: SentStatsInput): SentStats {
  return {
    sentLast7Days: input.sentLast7Days,
    sentLast30Days: input.sentLast30Days,
    openRate: rate(input.opened, input.sentRecipients),
    playRate: rate(input.played, input.sentRecipients),
    completionRate: rate(input.completed, input.sentRecipients),
    feedbackRate: rate(input.feedback, input.sentRecipients),
    replyRate: rate(input.replied, input.sentRecipients),
    emailsLeftToday: input.accounts.reduce(
      (total, account) => total + Math.max(0, account.dailyCap - account.usedInWindow),
      0,
    ),
  };
}
