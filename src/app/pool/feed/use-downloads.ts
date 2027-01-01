"use client";

import { useState } from "react";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import { downloadAccessAction } from "../actions";

/** Where the download of one track stands. Each but the first is an end; the listener may try again. */
export type DownloadStep =
  | "preparing"
  | { file: string }
  | { refused: Exclude<FullTrackAccess, { state: "open" }> }
  | "not_prepared"
  | "failed"
  | "gone";

export const hasStarted = (step: DownloadStep | undefined): boolean =>
  typeof step === "object" && "file" in step;

/** The browser keeps the page: the answer is a file, and one that fails is no new page. */
function save(file: string) {
  const link = document.createElement("a");
  link.href = file;
  link.download = "";
  link.click();
}

/** Why there was no file. The answer is the same for every reason, so their own account's is asked for. */
async function whyNot(entryId: string): Promise<DownloadStep> {
  const now = await downloadAccessAction(entryId);
  if (now === null) return "gone";
  return now.state === "open" ? "failed" : { refused: now };
}

async function prepare(entryId: string): Promise<DownloadStep> {
  try {
    const response = await fetch(`/pool/tracks/${entryId}/download`, { method: "POST" });
    if (response.ok) return { file: ((await response.json()) as { location: string }).location };
    if (response.status === 404) return await whyNot(entryId);
    return response.status === 503 ? "not_prepared" : "failed";
  } catch {
    return "failed";
  }
}

/**
 * The downloads of the feed. They live here and not in the window, because a
 * copy takes a while: the window may close and the feed go on, and a second
 * press must not start the same one again.
 */
export function useDownloads() {
  const [steps, setSteps] = useState<ReadonlyMap<string, DownloadStep>>(new Map());
  const set = (entryId: string, step: DownloadStep) =>
    setSteps((now) => new Map(now).set(entryId, step));
  return {
    steps,
    start: async (entryId: string) => {
      if (steps.get(entryId) === "preparing") return;
      set(entryId, "preparing");
      const step = await prepare(entryId);
      set(entryId, step);
      if (typeof step === "object" && "file" in step) save(step.file);
    },
    /** They have read how it ended. One that still runs stays. */
    forget: (entryId: string) =>
      setSteps((now) => {
        if (!now.has(entryId) || now.get(entryId) === "preparing") return now;
        const after = new Map(now);
        after.delete(entryId);
        return after;
      }),
  };
}
