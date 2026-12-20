"use client";

import { useSyncExternalStore } from "react";
import { saveWaveformAction } from "@/app/(app)/tracks/actions";
import { waveformOf } from "@/components/audio/waveform-of";
import { sentPercent, type Upload, type UploadFailure } from "@/server/domain/upload-queue";
import { createUploadManager, type UploadPorts } from "./upload-manager";

const send: UploadPorts["send"] = (trackId, file, { onPercent, signal }) =>
  new Promise((resolve) => {
    // XHR rather than fetch: it reports upload progress.
    const request = new XMLHttpRequest();
    request.open("PUT", `/api/tracks/${trackId}/audio`);
    request.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onPercent(sentPercent(event.loaded, event.total));
    };
    request.onload = () => {
      const body = (request.response ?? {}) as { id?: string; error?: UploadFailure };
      if (request.status === 201 && body.id) resolve({ ok: true, audioId: body.id });
      else resolve({ ok: false, error: body.error ?? "failed" });
    };
    request.onerror = () => resolve({ ok: false, error: "failed" });
    request.onabort = () => resolve({ ok: false, error: "failed" });
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });

/**
 * One queue per browser tab, outside React: no page, layout or navigation
 * owns an upload, so none of them can end it. Only used in the browser.
 */
export const uploads = createUploadManager({ send, waveformOf, saveWaveform: saveWaveformAction });

if (typeof window !== "undefined") {
  const warn = (event: BeforeUnloadEvent) => event.preventDefault();
  let warning = false;
  // Closing or reloading the tab does end an upload. The listener is there only
  // while one runs: it also keeps browsers from caching the page.
  uploads.subscribe(() => {
    if (uploads.isBusy() === warning) return;
    warning = !warning;
    if (warning) window.addEventListener("beforeunload", warn);
    else window.removeEventListener("beforeunload", warn);
  });
}

const NONE: readonly Upload[] = [];

export function useUploads(): readonly Upload[] {
  return useSyncExternalStore(uploads.subscribe, uploads.getUploads, () => NONE);
}
