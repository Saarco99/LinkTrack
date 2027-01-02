"use client";

import { useSyncExternalStore } from "react";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import type { CopyProgress } from "@/server/services/copy-line";
import { downloadAccessAction } from "../actions";
import { privateDownloadAccessAction } from "../private/track-actions";

/** The two kinds of pool: where the file is asked for, and who says why there was none. */
const PLACES = {
  pool: { path: "/pool/tracks", access: downloadAccessAction },
  private: { path: "/pool/private/tracks", access: privateDownloadAccessAction },
};
export type DownloadPlace = keyof typeof PLACES;

/** Where the download of one track stands. Each but the first is an end; the listener may try again. */
export type DownloadStep =
  | { preparing: CopyProgress | null }
  | { file: string }
  | { refused: Exclude<FullTrackAccess, { state: "open" }> }
  | "not_prepared"
  | "failed"
  | "gone";

export const hasStarted = (step: DownloadStep | undefined): boolean =>
  typeof step === "object" && "file" in step;

/** What the server says about the copy that is being made; null while it has not said anything. */
export const copyInMaking = (
  step: DownloadStep | undefined,
): { preparing: CopyProgress | null } | null =>
  typeof step === "object" && "preparing" in step ? step : null;

/** The browser keeps the page: the answer is a file, and one that fails is no new page. */
function save(file: string) {
  const link = document.createElement("a");
  link.href = file;
  link.download = "";
  link.click();
}

/** Why there was no file. The answer is the same for every reason, so their own account's is asked for. */
async function whyNot(place: DownloadPlace, id: string): Promise<DownloadStep> {
  const now = await PLACES[place].access(id);
  if (now === null) return "gone";
  return now.state === "open" ? "failed" : { refused: now };
}

async function prepare(place: DownloadPlace, id: string): Promise<DownloadStep> {
  try {
    const response = await fetch(`${PLACES[place].path}/${id}/download`, { method: "POST" });
    if (response.ok) return { file: ((await response.json()) as { location: string }).location };
    if (response.status === 404) return await whyNot(place, id);
    return response.status === 503 ? "not_prepared" : "failed";
  } catch {
    return "failed";
  }
}

const ASK_EVERY_MS = 1500;

/** Tells how far the copy is until the returned function is called. Without an answer the last one stays. */
function follow(
  place: DownloadPlace,
  id: string,
  tell: (progress: CopyProgress) => void,
): () => void {
  let isOver = false;
  const timer = setInterval(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      const response = await fetch(`${PLACES[place].path}/${id}/download/progress`);
      const progress = response.ok ? ((await response.json()) as CopyProgress | null) : null;
      if (progress !== null && !isOver) tell(progress);
    } catch {
      // The copy is made all the same, and the next question comes soon.
    }
  }, ASK_EVERY_MS);
  return () => {
    isOver = true;
    clearInterval(timer);
  };
}

/** By the track's place in its pool, whichever kind that is. */
type Steps = ReadonlyMap<string, DownloadStep>;
const NONE: Steps = new Map();

/*
 * The downloads of this tab. They live here and not in the window or in the
 * feed, because a copy takes a while: the window may close, and the listener
 * may look at their inbox and come back. A second press must not start the
 * same one again.
 */
let steps = NONE;
const readers = new Set<() => void>();

const askBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault();

function put(next: Steps) {
  steps = next;
  // A page that is closed gets no file. The listener is there only while a
  // copy is made: it also keeps browsers from caching the page.
  const isMaking = [...steps.values()].some((step) => copyInMaking(step) !== null);
  if (isMaking) window.addEventListener("beforeunload", askBeforeLeaving);
  else window.removeEventListener("beforeunload", askBeforeLeaving);
  for (const read of readers) read();
}

const set = (id: string, step: DownloadStep) => put(new Map(steps).set(id, step));

async function start(place: DownloadPlace, id: string) {
  if (copyInMaking(steps.get(id))) return;
  set(id, { preparing: null });
  const stop = follow(place, id, (preparing) => set(id, { preparing }));
  const step = await prepare(place, id).finally(stop);
  // Before the file: nothing is lost any more, so it must not bring up the question.
  set(id, step);
  if (typeof step === "object" && "file" in step) save(step.file);
}

/** They have read how it ended. One that still runs stays. */
function forget(id: string) {
  if (!steps.has(id) || copyInMaking(steps.get(id))) return;
  const after = new Map(steps);
  after.delete(id);
  put(after);
}

function subscribe(read: () => void) {
  readers.add(read);
  return () => void readers.delete(read);
}

export function useDownloads(place: DownloadPlace) {
  const now = useSyncExternalStore(
    subscribe,
    () => steps,
    () => NONE,
  );
  return { steps: now, start: (id: string) => start(place, id), forget };
}
