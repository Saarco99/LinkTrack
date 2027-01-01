"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import type { ReportState } from "@/components/pool/report-form";
import { fieldErrorsOf, readForm, type FieldErrors } from "@/lib/form";
import { logger } from "@/lib/logger";
import { findPoolListener, requireListener } from "@/server/auth/session";
import { listenerProfileInputSchema } from "@/server/domain/listener-profile";
import { questionSchema } from "@/server/domain/pool-message";
import { FEED_BATCH } from "@/server/domain/pool-feed";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import { POOL_REACTIONS } from "@/server/domain/pool-reactions";
import { REPORT_FIELDS, reportSchema } from "@/server/domain/pool-reports";
import { feedTracks, hideTrack, showAgain, type FeedTrack } from "@/server/services/pool-feed";
import { artistBehind, type ArtistInPool } from "@/server/services/pool-artists";
import { leavePool, saveListenerProfile, type LeavePoolResult } from "@/server/services/listeners";
import { askForDownload, shareEmail, type SendResult } from "@/server/services/pool-chats";
import { readDownloadAccess } from "@/server/services/pool-downloads";
import { clearHistory, keepTrack, takeBackPresses } from "@/server/services/pool-history";
import { setFeedLearns } from "@/server/services/pool-for-you";
import { sendPoolEmails } from "@/server/services/pool-emails";
import { reportTrack } from "@/server/services/pool-reports";
import { reactInPool } from "@/server/services/pool-results";
import { agreeToPromise, readFullTrackAccess } from "@/server/services/pool-sound";
import { startArtistSide } from "@/server/services/workspaces";

export type ListenerFormState =
  | { status: "idle" }
  | { status: "saved" }
  | {
      status: "error";
      values: { publicName: string; role: string; genres: string[] };
      fieldErrors: FieldErrors;
    };

export async function saveListenerAction(
  _previous: ListenerFormState,
  formData: FormData,
): Promise<ListenerFormState> {
  const { user } = await requireListener();
  const text = (name: string) => {
    const sent = formData.get(name);
    return typeof sent === "string" ? sent : "";
  };
  const values = {
    publicName: text("publicName"),
    role: text("role"),
    genres: formData.getAll("genres").filter((genre) => typeof genre === "string"),
  };
  const parsed = listenerProfileInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  await saveListenerProfile(user.id, parsed.data);
  refresh();
  return { status: "saved" };
}

/** The switch for what "For you" learns. */
export async function setFeedLearnsAction(on: boolean): Promise<void> {
  const { user } = await requireListener();
  await setFeedLearns(user.id, z.boolean().parse(on));
  refresh();
}

export type StartArtistState = { status: "idle" } | { status: "closed" };

/** Adds an artist side to the account and opens it. The listener side stays. */
export async function startArtistAction(): Promise<StartArtistState> {
  const { user } = await requireListener();
  const result = await startArtistSide({ userId: user.id, userName: user.name });
  // Deleted in another window a moment ago.
  if (!result.ok && result.code === "account_gone") redirect("/sign-in");
  if (!result.ok) return { status: "closed" };
  // Back must not show the settings of somebody who only listens.
  refresh();
  redirect("/dashboard");
}

/** Deletes the listener side, and the account when it has nothing else. */
export async function leavePoolAction(): Promise<LeavePoolResult> {
  const { user, signedInAt } = await requireListener();
  return leavePool({ userId: user.id, signedInAt });
}

/** "Report" on a track in the pool. The emails go out after the answer. */
export async function reportTrackAction(
  entryId: string,
  _previous: ReportState,
  formData: FormData,
): Promise<ReportState> {
  const listener = await findPoolListener();
  const { values, input } = readForm(formData, REPORT_FIELDS);
  const id = z.uuid().safeParse(entryId);
  if (!listener || !id.success) {
    return { status: "error", values, fieldErrors: {}, problem: "gone" };
  }
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error), problem: null };
  }
  const result = await reportTrack({
    userId: listener.user.id,
    entryId: id.data,
    ...parsed.data,
  });
  if (!result.ok) return { status: "error", values, fieldErrors: {}, problem: result.code };
  const { track, reporter, admins } = result;
  after(async () => {
    await sendPoolEmails([reporter], { kind: "reported", track });
    await sendPoolEmails(admins, { kind: "newReport", track });
  });
  return { status: "sent" };
}

/** With the server's time, so that a page can tell if it knows something newer (pool-visit.tsx). */
export type Answered<State> = { state: State; at: number };
const answered = <State>(state: State): Answered<State> => ({ state, at: Date.now() });

export interface ReactionState {
  like: boolean;
  wouldPlay: boolean;
  /** The last press did not count: the track left the pool in the meantime. */
  gone: boolean;
}

/** "Like" and "I'd play it": a press turns the button on, the next one off again. */
export async function reactAction(
  entryId: string,
  previous: ReactionState,
  formData: FormData,
): Promise<Answered<ReactionState>> {
  const listener = await findPoolListener();
  const reaction = z.enum(POOL_REACTIONS).safeParse(formData.get("reaction"));
  const id = z.uuid().safeParse(entryId);
  if (!listener || !id.success || !reaction.success) return answered({ ...previous, gone: true });
  const on = previous[reaction.data] !== true;
  const input = { userId: listener.user.id, entryId: id.data, reaction: reaction.data, on };
  if (!(await reactInPool(input))) return answered({ ...previous, gone: true });
  return answered({ ...previous, [reaction.data]: on, gone: false });
}

/** Takes "Like" and "I'd play it" back from the listener's own list, also on tracks that left the pool. */
export async function takeBackLikesAction(entryId: string): Promise<void> {
  const { user } = await requireListener();
  const id = z.uuid().safeParse(entryId);
  if (!id.success) return;
  await takeBackPresses(user.id, id.data);
  refresh();
}

/** "Keep" in the feed, on or off. False when it was not saved. */
export async function keepTrackAction(entryId: string, on: boolean): Promise<boolean> {
  const listener = await findPoolListener();
  const input = z.object({ id: z.uuid(), on: z.boolean() }).safeParse({ id: entryId, on });
  if (!listener || !input.success) return false;
  return keepTrack(listener.user.id, input.data.id, input.data.on);
}

/** Takes "Keep" off in the listener's own list, also on tracks that left the pool. */
export async function stopKeepingAction(entryId: string): Promise<void> {
  const { user } = await requireListener();
  const id = z.uuid().safeParse(entryId);
  if (!id.success) return;
  await keepTrack(user.id, id.data, false);
  refresh();
}

/** "Stop showing my address" in the settings. */
export async function hideEmailAction(chatId: string): Promise<void> {
  const { user } = await requireListener();
  const id = z.uuid().safeParse(chatId);
  if (id.success) await shareEmail({ userId: user.id, chatId: id.data, on: false });
  refresh();
}

export async function clearHistoryAction(): Promise<void> {
  const { user } = await requireListener();
  await clearHistory(user.id);
  refresh();
}

/** The next tracks of a feed whose order the page has. Null for somebody who may not hear them. */
export async function feedTracksAction(entryIds: string[]): Promise<FeedTrack[] | null> {
  const listener = await findPoolListener();
  const ids = z.array(z.uuid()).max(FEED_BATCH).safeParse(entryIds);
  return listener && ids.success ? feedTracks(listener.user.id, ids.data) : null;
}

/** The artist behind a track. Null when they do not show it, or this listener may not hear the track. */
export async function artistBehindAction(entryId: string): Promise<ArtistInPool | null> {
  const listener = await findPoolListener();
  const id = z.uuid().safeParse(entryId);
  return listener && id.success ? artistBehind(listener.user.id, id.data) : null;
}

/** What stands between a listener and a full track now. Null for somebody who may not hear any. */
export async function fullTrackAccessAction(entryId: string): Promise<FullTrackAccess | null> {
  const listener = await findPoolListener();
  const id = z.uuid().safeParse(entryId);
  return listener && id.success ? readFullTrackAccess(listener.user.id, id.data) : null;
}

/** Why a download did not start: about their own account, or null when the track gives them none. */
export async function downloadAccessAction(entryId: string): Promise<FullTrackAccess | null> {
  const listener = await findPoolListener();
  const id = z.uuid().safeParse(entryId);
  return listener && id.success ? readDownloadAccess(listener.user.id, id.data) : null;
}

export type AskAnswer =
  "asked" | "open" | "too_long" | "failed" | Extract<SendResult, { ok: false }>["code"];

/** "Ask for a download", with a few words or none. */
export async function askForDownloadAction(entryId: string, words: string): Promise<AskAnswer> {
  const listener = await findPoolListener();
  const id = z.uuid().safeParse(entryId);
  if (!listener || !id.success) return "gone";
  const question = questionSchema.safeParse(words);
  if (!question.success) return "too_long";
  try {
    const asked = await askForDownload(listener.user.id, {
      entryId: id.data,
      words: question.data,
    });
    return asked.ok ? "asked" : asked.code;
  } catch (error) {
    // The error of a query holds its values, and the words are among them.
    logger.error("asking for a download failed", {
      kind: error instanceof Error ? error.name : "",
    });
    return "failed";
  }
}

/** They promise not to record what they hear, and not to pass it on. False when it was not saved. */
export async function agreeToPromiseAction(): Promise<boolean> {
  const listener = await findPoolListener();
  if (!listener) return false;
  await agreeToPromise(listener.user.id);
  return true;
}

/** "Not for me". False when it was not saved. */
export async function hideTrackAction(entryId: string): Promise<boolean> {
  const listener = await findPoolListener();
  const id = z.uuid().safeParse(entryId);
  return listener !== null && id.success && hideTrack(listener.user.id, id.data);
}

/** Takes "Not for me" back. */
export async function showAgainAction(entryId: string): Promise<boolean> {
  const { user } = await requireListener();
  const id = z.uuid().safeParse(entryId);
  if (!id.success) return false;
  await showAgain(user.id, id.data);
  return true;
}

/** Takes every "Not for me" back. */
export async function showAllAgainAction(): Promise<void> {
  const { user } = await requireListener();
  await showAgain(user.id, null);
  refresh();
}
