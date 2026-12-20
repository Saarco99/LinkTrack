import type { Waveform } from "@/server/domain/audio";
import {
  canRetry,
  enqueue,
  isRunning,
  nextUpload,
  type Upload,
  type UploadFailure,
} from "@/server/domain/upload-queue";

export type SendResult = { ok: true; audioId: string } | { ok: false; error: UploadFailure };

/** What an upload needs from the browser and the server. */
export interface UploadPorts {
  send(
    trackId: string,
    file: File,
    options: { onPercent: (percent: number) => void; signal: AbortSignal },
  ): Promise<SendResult>;
  /** Null when the waveform cannot be drawn; the upload counts all the same. */
  waveformOf(file: File): Promise<Waveform | null>;
  saveWaveform(trackId: string, audioId: string, waveform: Waveform): Promise<unknown>;
}

/** The track a file is for, as the widget shows it. */
export type UploadTarget = Pick<Upload, "trackId" | "trackTitle" | "limitBytes">;

export interface UploadManager {
  subscribe(listener: () => void): () => void;
  getUploads(): readonly Upload[];
  isBusy(): boolean;
  add(target: UploadTarget, file: File): void;
  retry(id: number): void;
  /** Stops an upload that still runs, or clears one that ended. */
  remove(id: number): void;
  stopAll(): void;
  /** Uploads belong to the account that started them: another one starts empty. */
  claim(ownerId: string): void;
}

/** Runs the queue of uploads, whichever page the artist is on. */
export function createUploadManager(ports: UploadPorts): UploadManager {
  let uploads: readonly Upload[] = [];
  let owner: string | null = null;
  let lastId = 0;
  const files = new Map<number, File>();
  const listeners = new Set<() => void>();
  let sending: { id: number; controller: AbortController } | null = null;

  const set = (next: readonly Upload[]) => {
    uploads = next;
    for (const listener of listeners) listener();
  };
  const change = (id: number, patch: Partial<Upload>) =>
    set(uploads.map((upload) => (upload.id === id ? { ...upload, ...patch } : upload)));

  const run = async ({ id, trackId }: Upload, file: File, signal: AbortSignal) => {
    // Drawn from the file on this device while it is sent.
    const drawing = ports.waveformOf(file).catch(() => null);
    const result = await ports
      .send(trackId, file, {
        signal,
        onPercent: (percent) => {
          if (signal.aborted) return;
          change(id, { percent, phase: percent < 100 ? "sending" : "finishing" });
        },
      })
      .catch((): SendResult => ({ ok: false, error: "failed" }));
    if (signal.aborted) return;
    if (!result.ok) return change(id, { phase: "failed", error: result.error });
    change(id, { phase: "finishing", percent: 100 });
    const waveform = await drawing;
    if (waveform && !signal.aborted) {
      // The file is stored; the track page draws a missing waveform by itself.
      await ports.saveWaveform(trackId, result.audioId, waveform).catch(() => undefined);
    }
    if (signal.aborted) return;
    files.delete(id);
    change(id, { phase: "done" });
  };

  const startNext = () => {
    if (sending) return;
    const upload = nextUpload(uploads);
    const file = upload && files.get(upload.id);
    if (!upload || !file) return;
    const controller = new AbortController();
    const current = { id: upload.id, controller };
    sending = current;
    change(upload.id, { phase: "sending", percent: 0, error: null });
    void run(upload, file, controller.signal).finally(() => {
      if (sending !== current) return;
      sending = null;
      startNext();
    });
  };

  const stop = (id: number) => {
    if (sending?.id !== id) return;
    const { controller } = sending;
    sending = null;
    controller.abort();
  };

  const manager: UploadManager = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getUploads: () => uploads,
    isBusy: () => uploads.some(isRunning),
    add({ trackId, trackTitle, limitBytes }, file) {
      const id = lastId + 1;
      const next = enqueue(uploads, { id, trackId, trackTitle, limitBytes });
      if (!next) return;
      lastId = id;
      for (const known of files.keys()) {
        if (!next.some((upload) => upload.id === known)) files.delete(known);
      }
      files.set(id, file);
      set(next);
      startNext();
    },
    retry(id) {
      const upload = uploads.find((other) => other.id === id);
      const file = files.get(id);
      if (upload && file && canRetry(upload)) manager.add(upload, file);
    },
    remove(id) {
      stop(id);
      files.delete(id);
      set(uploads.filter((upload) => upload.id !== id));
      startNext();
    },
    stopAll() {
      if (sending) stop(sending.id);
      files.clear();
      if (uploads.length > 0) set([]);
    },
    claim(ownerId) {
      if (owner !== null && owner !== ownerId) manager.stopAll();
      owner = ownerId;
    },
  };
  return manager;
}
