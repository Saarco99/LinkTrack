import type { RerunPreview, RunAgainResult } from "@/server/services/campaign-rerun";

/** The result of "Use again" when it made no copy; on success the action redirects. */
export type RunAgainState =
  { status: "idle" } | { status: "error"; reason: Extract<RunAgainResult, { ok: false }>["error"] };

export const idleRunAgainState: RunAgainState = { status: "idle" };

/** A track the copy can be made for. */
export interface CopyTrackChoice {
  id: string;
  title: string;
  version: string | null;
}

export interface CopyDialogData {
  preview: RerunPreview;
  tracks: CopyTrackChoice[];
  releases: { id: string; title: string }[];
}
