import "server-only";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { logger } from "@/lib/logger";
import { db } from "@/server/db/client";
import { localDateIn, releaseIsDue, type ReleaseDayInput } from "@/server/domain/release-day";
import { trackName } from "@/server/domain/tracks";
import { addRecipientChannels } from "@/server/repositories/campaigns";
import type { Executor } from "@/server/repositories/messages";
import {
  clearReleaseDay,
  countWaitingMessages,
  createThanksCampaign,
  deleteEmptyCampaign,
  findSupporters,
  findThanksCampaign,
  getReleaseDay,
  holdThanksForRelease,
  listReleaseCandidates,
  markReleased,
  storeReleaseDay,
} from "@/server/repositories/release-day";
import { saveListenersAnswer, takeAnswerBack } from "./pool-out-now";

export { countWaitingMessages, getReleaseDay };

const log = logger.child({ component: "release-day" });

/*
 * Release day (maintainer design, 2026-12-22). Nothing here sends anything:
 * the thank-you note is a draft campaign whose messages are drafts, and the
 * artist reviews and approves it in the normal campaign steps (CLAUDE.md §2.1).
 */

type Actor = { kind: "user"; userId: string } | { kind: "system" };

/** The default thank-you text, merge fields as written; in the instance language. */
function thanksText(track: { title: string; version: string | null }) {
  const t = createTranslator({
    locale: defaultLocale,
    messages,
    namespace: "campaigns.releaseThanks",
  });
  return {
    name: t("name", { track: trackName(track) }),
    subject: t("subject", { track: "{{track}}" }),
    body: t("body", {
      firstName: "{{first_name}}",
      track: "{{track}}",
      link: "{{listen_link}}",
    }),
  };
}

/**
 * The track's thank-you draft: the one it has (prepared once, even if the
 * artist undoes and sets release day again), or a new one for its
 * supporters. Null when nobody supported it, so no empty draft waits.
 */
async function prepareThanks(
  tx: Executor,
  workspaceId: string,
  trackId: string,
  track: { title: string; version: string | null },
  actor: Actor,
): Promise<string | null> {
  const existing = await findThanksCampaign(tx, workspaceId, trackId);
  if (existing) return existing.id;
  const supporters = await findSupporters(tx, workspaceId, trackId);
  if (supporters.length === 0) return null;
  const userId = actor.kind === "user" ? actor.userId : null;
  const campaignId = await createThanksCampaign(
    tx,
    workspaceId,
    trackId,
    thanksText(track),
    userId,
  );
  const { added } = await addRecipientChannels(workspaceId, campaignId, supporters, userId, {
    tx,
    actorKind: actor.kind,
  });
  if (added === 0) {
    await deleteEmptyCampaign(tx, workspaceId, campaignId);
    return null;
  }
  return campaignId;
}

export type SaveReleaseDayResult =
  { ok: true; out: boolean; thanksCampaignId: string | null } | { ok: false };

/**
 * Saves the Release day form. A date that has begun in the artist's zone puts
 * the track out at once and prepares the thank-you draft; a later one sets
 * it ahead (Scheduled), and the sweep does the rest on the day.
 */
export async function saveReleaseDay(
  workspaceId: string,
  trackId: string,
  input: ReleaseDayInput,
  actorUserId: string,
  now: Date = new Date(),
): Promise<SaveReleaseDayResult> {
  return db().transaction(async (tx): Promise<SaveReleaseDayResult> => {
    const stored = await storeReleaseDay(tx, workspaceId, trackId, input, now);
    if (!stored.ok) return { ok: false };
    if (input.tellListeners !== undefined) {
      await saveListenersAnswer(tx, { workspaceId, trackId, tell: input.tellListeners });
    }
    if (!stored.out) {
      // The date moved ahead of a track that was out: its thank-you waits too.
      await holdThanksForRelease(tx, workspaceId, trackId, actorUserId);
      return { ok: true, out: false, thanksCampaignId: null };
    }
    const thanksCampaignId = await prepareThanks(
      tx,
      workspaceId,
      trackId,
      { title: stored.trackTitle, version: stored.trackVersion },
      { kind: "user", userId: actorUserId },
    );
    return { ok: true, out: true, thanksCampaignId };
  });
}

/**
 * "Not out yet": the private pages come back; nothing is deleted. The
 * thank-you draft stays with its edits, but a message telling people the
 * track is out must not go while it is not: any approved and not yet sent
 * goes back to draft, for a new approval once the track is out again. So does
 * the yes to telling listeners of the pool.
 */
export async function undoReleaseDay(
  workspaceId: string,
  trackId: string,
  actorUserId: string,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const cleared = await clearReleaseDay(workspaceId, trackId, tx);
    if (cleared) {
      await holdThanksForRelease(tx, workspaceId, trackId, actorUserId);
      await takeAnswerBack(tx, { workspaceId, trackId });
    }
    return cleared;
  });
}

/**
 * The scheduled switch (worker sweep): every track set ahead whose date has
 * begun in its artist's zone turns out, once, and gets its thank-you draft.
 * Returns how many tracks turned out.
 */
export async function switchDueReleases(now: Date): Promise<number> {
  const due = (await listReleaseCandidates(now)).filter((candidate) =>
    releaseIsDue(candidate, candidate.timeZone, now),
  );
  let switched = 0;
  for (const { workspaceId, trackId, timeZone } of due) {
    // One track's failure must not stop the others.
    try {
      const done = await db().transaction(async (tx) => {
        const released = await markReleased(
          tx,
          workspaceId,
          trackId,
          now,
          localDateIn(now, timeZone),
        );
        if (!released) return false;
        await prepareThanks(tx, workspaceId, trackId, released, { kind: "system" });
        return true;
      });
      if (done) switched += 1;
    } catch (error) {
      log.error("release day switch failed for a track", { workspaceId, trackId, error });
    }
  }
  if (switched > 0) log.info("tracks turned out", { count: switched });
  return switched;
}
