/** "Night Drive (Extended Mix)", as the {{track}} merge field writes it. */
export function trackLabel(title: string, version: string | null): string {
  return version ? `${title} (${version})` : title;
}

/** The library page of what a campaign sends. */
export function subjectHref(subject: { trackId: string | null; releaseId: string | null }): string {
  return subject.releaseId === null
    ? `/tracks/${subject.trackId}`
    : `/tracks/releases/${subject.releaseId}`;
}

/** An email account in a list to pick from. */
export function accountOption(account: { id: string; label: string; fromEmail: string }) {
  return {
    value: account.id,
    label: `${account.label} <${account.fromEmail}>`,
    email: account.fromEmail,
  };
}
