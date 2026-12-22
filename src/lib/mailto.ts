/** The subject of a team or group deal email (spec: personal copies §7.7). */
export const TEAM_DEAL_SUBJECT = "Team or group deal for LinkTrack";

/**
 * A link that opens a new email to the support address. The subject stays in
 * English on purpose: it is how support sorts these emails.
 */
export function teamDealMailto(supportEmail: string): string {
  return `mailto:${supportEmail}?subject=${encodeURIComponent(TEAM_DEAL_SUBJECT)}`;
}
