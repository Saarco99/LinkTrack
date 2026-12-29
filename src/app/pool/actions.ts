"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import type { ReportState } from "@/components/pool/report-form";
import { fieldErrorsOf, readForm, type FieldErrors } from "@/lib/form";
import { logger } from "@/lib/logger";
import { findListener, findPoolListener, requireListener } from "@/server/auth/session";
import { listenerProfileInputSchema } from "@/server/domain/listener-profile";
import { commentSchema } from "@/server/domain/pool-comment";
import { COMMENT_MAX, POOL_REACTIONS } from "@/server/domain/pool-reactions";
import { REPORT_FIELDS, reportSchema } from "@/server/domain/pool-reports";
import { leavePool, saveListenerProfile, type LeavePoolResult } from "@/server/services/listeners";
import { clearHistory } from "@/server/services/pool-history";
import { sendPoolEmails } from "@/server/services/pool-emails";
import { reportTrack } from "@/server/services/pool-reports";
import { reactInPool, writeToArtist } from "@/server/services/pool-results";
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

export interface ContactState {
  on: boolean;
  gone: boolean;
}

/** "Let this artist contact me": shows the artist the email address, until the next press. */
export async function contactAction(
  entryId: string,
  previous: ContactState,
): Promise<Answered<ContactState>> {
  const on = !previous.on;
  // Taking it back works at any time: the pool may be closed, or this account blocked.
  const listener = await (on ? findPoolListener() : findListener());
  const id = z.uuid().safeParse(entryId);
  if (!listener || !id.success) return answered({ ...previous, gone: true });
  const input = { userId: listener.user.id, entryId: id.data, reaction: "contact" as const, on };
  return answered((await reactInPool(input)) ? { on, gone: false } : { ...previous, gone: true });
}

export interface CommentState {
  /** What the artist reads now. */
  comment: string | null;
  /** What was typed, while it could not be saved. */
  typed: string | null;
  answer: "saved" | "deleted" | "too_long" | "gone" | "removed" | "failed" | null;
}

/** Words for the artist. An empty field deletes them. */
export async function writeToArtistAction(
  entryId: string,
  previous: CommentState,
  formData: FormData,
): Promise<Answered<CommentState>> {
  const typed = commentSchema.parse(formData.get("comment"));
  const listener = await (typed === "" ? findListener() : findPoolListener());
  const id = z.uuid().safeParse(entryId);
  if (!listener || !id.success) return answered({ ...previous, typed, answer: "gone" });
  if (typed.length > COMMENT_MAX) return answered({ ...previous, typed, answer: "too_long" });
  const comment = typed === "" ? null : typed;
  const input = { userId: listener.user.id, entryId: id.data, comment };
  const result = await writeToArtist(input).catch((error: unknown) => {
    // The error of a query holds its values, and nobody but the artist reads these.
    logger.error("a comment was not saved", { kind: error instanceof Error ? error.name : "" });
    return "failed" as const;
  });
  if (result !== "saved") return answered({ ...previous, typed, answer: result });
  return answered({ comment, typed: null, answer: comment === null ? "deleted" : "saved" });
}

const TAKEN_BACK = ["contact", "comment", "likes"] as const;

/** The same from the listener's settings and their own list, also for tracks that left the pool. */
export async function takeBackAction(
  entryId: string,
  what: (typeof TAKEN_BACK)[number],
): Promise<void> {
  const { user } = await requireListener();
  const input = z.object({ entryId: z.uuid(), what: z.enum(TAKEN_BACK) });
  const parsed = input.safeParse({ entryId, what });
  if (!parsed.success) return;
  const key = { userId: user.id, entryId: parsed.data.entryId };
  if (parsed.data.what === "comment") await writeToArtist({ ...key, comment: null });
  else {
    const reactions = parsed.data.what === "likes" ? POOL_REACTIONS : (["contact"] as const);
    for (const reaction of reactions) await reactInPool({ ...key, reaction, on: false });
  }
  refresh();
}

export async function clearHistoryAction(): Promise<void> {
  const { user } = await requireListener();
  await clearHistory(user.id);
  refresh();
}
