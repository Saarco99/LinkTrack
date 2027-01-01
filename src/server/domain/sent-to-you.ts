/**
 * `off`: nothing of "Sent to you" exists. `testers`: only for platform admins and
 * the people on the list of testers, to try it on the live server. `open`: for
 * everybody. In both, only with a plan that has it.
 */
export const SENT_TO_YOU_MODES = ["off", "testers", "open"] as const;
export type SentToYouMode = (typeof SENT_TO_YOU_MODES)[number];

// A listening token has no "~", so the two never mix.
const SENT_KEY = /^~([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/**
 * Stands where a listening token stands in an address, `/l/~<link id>`, for
 * somebody who is signed in (ADR-0011). It is no secret: it opens nothing
 * without the account that the promo was sent to.
 */
export const sentKeyOf = (listenLinkId: string): string => `~${listenLinkId}`;

/** The link id in such a key, or null for anything else. */
export const linkIdOfSentKey = (key: string): string | null => SENT_KEY.exec(key)?.[1] ?? null;
