const DAY_MS = 24 * 60 * 60 * 1000;

export interface ListenLinkState {
  tokenHash: string | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/**
 * A link opens only once a token was issued, before it expires and while it is
 * not revoked. A token without an expiry was not issued through
 * `issueListenToken`, so it stays closed. Callers answer every closed case the
 * same way (CLAUDE.md §10).
 */
export function isListenLinkOpen(link: ListenLinkState, now: Date): boolean {
  return (
    link.tokenHash !== null &&
    link.revokedAt === null &&
    link.expiresAt !== null &&
    link.expiresAt.getTime() > now.getTime()
  );
}

/** Expiry counts from the moment the token is issued, that is, from delivery. */
export function listenLinkExpiresAt(issuedAt: Date, expiryDays: number): Date {
  return new Date(issuedAt.getTime() + expiryDays * DAY_MS);
}
