import type { RunAgainResult } from "@/server/services/campaign-rerun";

/** The result of "Run again" when it made no copy; on success the action redirects. */
export type RunAgainState =
  { status: "idle" } | { status: "error"; reason: Extract<RunAgainResult, { ok: false }>["error"] };

export const idleRunAgainState: RunAgainState = { status: "idle" };
