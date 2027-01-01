import "server-only";
import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { env } from "@/lib/env";
import { getAuth } from "@/server/auth/auth";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import { isListenLinkOpen } from "@/server/domain/listening/links";
import { linkIdOfSentKey } from "@/server/domain/sent-to-you";
import { findLinkSentTo, triesSentToYou, type SentLink } from "@/server/repositories/sent-to-you";
import { hasBenefit } from "./plans";
import { findOwnOptOuts } from "./suppression";
import { getActiveMembership } from "./workspaces";

/*
 * "Sent to you" (ADR-0011): the promos that came to the confirmed address of
 * an account, with the same private links as in the emails. It works without
 * the track pool. Artists never learn of it, and nothing about it is stored.
 */

/** `plan`: this server has the list, and the person's plan does not. */
export type SentToYouStanding = "on" | "plan" | "off";

/** Nobody on this server has the list. */
export const sentToYouIsOff = (): boolean => env().SENT_TO_YOU === "off";

export async function sentToYouStanding(
  userId: string,
  workspaceId: string | null,
): Promise<SentToYouStanding> {
  const mode = env().SENT_TO_YOU;
  // A plan belongs to a workspace, and a listener has none.
  if (mode === "off" || workspaceId === null) return "off";
  if (mode === "testers" && !(await triesSentToYou(userId))) return "off";
  return (await hasBenefit(workspaceId, "sentToYou")) ? "on" : "plan";
}

/** Who asks, when they may use the list. Says nothing about any link. */
async function findReader(): Promise<string | null> {
  if (sentToYouIsOff()) return null;
  const requestHeaders = await headers();
  if (!getSessionCookie(requestHeaders, { cookiePrefix: AUTH_COOKIE_PREFIX })) return null;
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const membership = await getActiveMembership(session.user.id);
  const standing = await sentToYouStanding(session.user.id, membership?.workspaceId ?? null);
  return standing === "on" ? session.user.id : null;
}

/**
 * The link behind `~<link id>` when it was sent to the person who asks, for
 * their opt-out, which works for a closed link as well. Everything about the
 * person is asked before the link is looked for, so the answer for somebody
 * else's link comes in the same steps as for one that never was.
 */
export async function findSentLink(key: string): Promise<SentLink | null> {
  const linkId = linkIdOfSentKey(key);
  const reader = linkId && (await findReader());
  return reader ? findLinkSentTo(reader, linkId) : null;
}

/** The same link while it opens and the person did not opt out. */
export async function openSentLink(key: string, now: Date): Promise<SentLink | null> {
  const link = await findSentLink(key);
  if (!link || !isListenLinkOpen(link, now)) return null;
  const optedOut = await findOwnOptOuts(link.workspaceId, [link.contactId]);
  return optedOut.size > 0 ? null : link;
}
