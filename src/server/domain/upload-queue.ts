import { audioLimits } from "./audio";

/*
 * Uploads in the artist's browser, as a list that outlives the page they were
 * started on. One file goes out at a time: two would share the same connection
 * and both arrive later. Pure, so the rules are tested without a browser.
 */

export type UploadFailure =
  "not_audio" | "too_large" | "storage_full" | "empty" | "not_found" | "failed";

/**
 * `finishing`: the server has every byte and is storing it, or the waveform
 * is being saved. It can no longer be cancelled.
 */
export type UploadPhase = "waiting" | "sending" | "finishing" | "done" | "failed";

export interface Upload {
  id: number;
  trackId: string;
  trackTitle: string;
  phase: UploadPhase;
  percent: number;
  error: UploadFailure | null;
  /** The workspace's storage limit when the file was picked, for the "does not fit" text. */
  limitBytes: number | null;
}

export function isRunning(upload: Upload): boolean {
  return upload.phase !== "done" && upload.phase !== "failed";
}

/**
 * What is wrong with a file before any of it is sent. The server checks all of
 * this again; this only saves waiting for an upload it would refuse.
 */
export function uploadProblem(
  file: { name: string; type: string; size: number },
  storage: { usedBytes: number; limitBytes: number | null; replacingBytes: number },
): UploadFailure | null {
  const looksLikeAudio =
    /\.(wav|mp3)$/i.test(file.name) ||
    ["audio/wav", "audio/x-wav", "audio/mpeg"].includes(file.type);
  if (!looksLikeAudio) return "not_audio";
  if (file.size > audioLimits.maxBytes) return "too_large";
  const full =
    storage.limitBytes !== null &&
    storage.usedBytes - storage.replacingBytes + file.size > storage.limitBytes;
  return full ? "storage_full" : null;
}

/** The same file can only get through later when something outside it changed. */
export function canRetry(upload: Upload): boolean {
  return (
    upload.phase === "failed" && (upload.error === "failed" || upload.error === "storage_full")
  );
}

/**
 * Adds a file at the end of the line. A track has one upload at a time: one
 * that still runs stays (null), a finished or failed one gives way.
 */
export function enqueue(
  uploads: readonly Upload[],
  next: Pick<Upload, "id" | "trackId" | "trackTitle" | "limitBytes">,
): Upload[] | null {
  const earlier = uploads.find((upload) => upload.trackId === next.trackId);
  if (earlier && isRunning(earlier)) return null;
  return [
    ...uploads.filter((upload) => upload !== earlier),
    { ...next, phase: "waiting", percent: 0, error: null },
  ];
}

/** The upload whose turn it is, or null while another one runs. */
export function nextUpload(uploads: readonly Upload[]): Upload | null {
  if (uploads.some((upload) => upload.phase === "sending" || upload.phase === "finishing")) {
    return null;
  }
  return uploads.find((upload) => upload.phase === "waiting") ?? null;
}

/** The share that is out, rounded down: 100 only once everything is. */
export function sentPercent(loaded: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : 0;
}

export interface UploadNews {
  kind: "started" | "done" | "failed";
  upload: Upload;
}

/** What is worth telling a screen reader between two states: never a percent. */
export function uploadNews(before: readonly Upload[], after: readonly Upload[]): UploadNews[] {
  return after.flatMap((upload): UploadNews[] => {
    const was = before.find((other) => other.id === upload.id)?.phase;
    if (was === upload.phase) return [];
    if (upload.phase === "sending") return [{ kind: "started", upload }];
    if (upload.phase === "done" || upload.phase === "failed")
      return [{ kind: upload.phase, upload }];
    return [];
  });
}
