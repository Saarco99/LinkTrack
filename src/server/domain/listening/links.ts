const DAY_MS = 24 * 60 * 60 * 1000;

export interface ListenLinkState {
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/**
 * A link opens before it expires and while it is not revoked. The first issued
 * token sets the expiry, so a link without one never had a token issued
 * through `issueListenToken` and stays closed. Callers answer every closed case the
 * same way (CLAUDE.md §10).
 */
export function isListenLinkOpen(link: ListenLinkState, now: Date): boolean {
  return (
    link.revokedAt === null && link.expiresAt !== null && link.expiresAt.getTime() > now.getTime()
  );
}

/** Expiry counts from the moment the first token is issued, that is, from delivery. */
export function listenLinkExpiresAt(issuedAt: Date, expiryDays: number): Date {
  return new Date(issuedAt.getTime() + expiryDays * DAY_MS);
}
