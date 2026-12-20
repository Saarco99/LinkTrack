"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition, type DragEvent } from "react";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import { HoldButton } from "@/components/hold-button";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { audioLimits, computeLevels, isLegacyWaveform, type Waveform } from "@/server/domain/audio";
import { trackAudioSrc } from "@/server/domain/stream-copy";
import type { TrackAudioView } from "@/server/repositories/track-audio";
import type { StorageUsage } from "@/server/services/track-audio";
import { removeTrackAudioAction, saveWaveformAction } from "../actions";

type UploadError = "not_audio" | "too_large" | "storage_full" | "empty" | "not_found" | "failed";
type Status =
  { kind: "idle" } | { kind: "uploading"; percent: number } | { kind: "error"; error: UploadError };

const ACCEPT = ".wav,.mp3,audio/wav,audio/x-wav,audio/mpeg";

function looksLikeAudio(file: File): boolean {
  return (
    /\.(wav|mp3)$/i.test(file.name) ||
    ["audio/wav", "audio/x-wav", "audio/mpeg"].includes(file.type)
  );
}

const MB = 1024 * 1024;

/** Sizes as the artist reads them: MB below 1 GB, GB from there. */
function sizeLabel(bytes: number): { amount: string; unit: "MB" | "GB" } {
  if (bytes >= 1024 * MB) {
    return { amount: (bytes / (1024 * MB)).toFixed(1).replace(/\.0$/, ""), unit: "GB" };
  }
  return { amount: String(Math.ceil(bytes / MB)), unit: "MB" };
}

/**
 * Decodes the file in the browser to draw its waveform, so the server needs
 * no audio tools. Browsers that cannot decode it still get the upload.
 */
async function waveformOf(file: Blob): Promise<Waveform | null> {
  try {
    const context = new OfflineAudioContext(1, 1, 44_100);
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
      buffer.getChannelData(index),
    );
    return {
      peaks: computeLevels(channels, audioLimits.peaks),
      durationMs: Math.max(1, Math.round(buffer.duration * 1000)),
    };
  } catch {
    return null;
  }
}

function send(
  trackId: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<{ ok: true; id: string } | { ok: false; error: UploadError }> {
  return new Promise((resolve) => {
    // XHR rather than fetch: it reports upload progress.
    const request = new XMLHttpRequest();
    request.open("PUT", `/api/tracks/${trackId}/audio`);
    request.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    request.responseType = "json";
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      const body = (request.response ?? {}) as { id?: string; error?: UploadError };
      if (request.status === 201 && body.id) resolve({ ok: true, id: body.id });
      else resolve({ ok: false, error: body.error ?? "failed" });
    };
    request.onerror = () => resolve({ ok: false, error: "failed" });
    request.send(file);
  });
}

export function AudioUpload({
  trackId,
  trackTitle,
  artworkUrl,
  audio,
  highlight,
  storage,
}: {
  trackId: string;
  trackTitle: string;
  artworkUrl: string | null;
  audio: TrackAudioView | null;
  highlight: { seconds: number; label: string } | null;
  storage: StorageUsage;
}) {
  const t = useTranslations("tracks.audio");
  const router = useRouter();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);
  const [removing, startRemoving] = useTransition();
  const [letGo, setLetGo] = useState(false);

  const upload = async (file: File) => {
    if (!looksLikeAudio(file)) return setStatus({ kind: "error", error: "not_audio" });
    if (file.size > audioLimits.maxBytes) return setStatus({ kind: "error", error: "too_large" });
    // The server checks again; this only saves waiting for an upload it would refuse.
    if (
      storage.limitBytes !== null &&
      storage.usedBytes - (audio?.sizeBytes ?? 0) + file.size > storage.limitBytes
    ) {
      return setStatus({ kind: "error", error: "storage_full" });
    }
    setStatus({ kind: "uploading", percent: 0 });
    const [result, waveform] = await Promise.all([
      send(trackId, file, (percent) => setStatus({ kind: "uploading", percent })),
      waveformOf(file),
    ]);
    if (!result.ok) return setStatus({ kind: "error", error: result.error });
    if (waveform) await saveWaveformAction(trackId, result.id, waveform);
    setStatus({ kind: "idle" });
    router.refresh();
  };

  const used = sizeLabel(storage.usedBytes);
  const limit = sizeLabel(storage.limitBytes ?? 0);
  const usedText = `${used.amount} ${used.unit}`;
  const limitText = `${limit.amount} ${limit.unit}`;

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void upload(file);
  };

  // Waveforms saved in an older format draw as a flat block on loud tracks.
  // The artist's own browser redraws them once from the stored file, as an
  // upload would, so nobody has to upload again.
  const redrawn = useRef<string | null>(null);
  useEffect(() => {
    if (!audio || redrawn.current === audio.id) return;
    if (audio.peaks !== null && !isLegacyWaveform(audio.peaks)) return;
    redrawn.current = audio.id;
    const controller = new AbortController();
    let finished = false;
    void (async () => {
      try {
        // The original, so the waveform is drawn from the file itself.
        const response = await fetch(`/api/tracks/${trackId}/audio?v=${audio.id}`, {
          signal: controller.signal,
        });
        const waveform = response.ok ? await waveformOf(await response.blob()) : null;
        if (waveform && !controller.signal.aborted) {
          const saved = await saveWaveformAction(trackId, audio.id, waveform);
          if (saved.ok) router.refresh();
        }
      } catch {
        // Offline: the old waveform stays, and the next visit tries again.
      } finally {
        finished = true;
      }
    })();
    return () => {
      controller.abort();
      // Interrupted before it finished: let the next run start over.
      if (!finished) redrawn.current = null;
    };
  }, [audio, trackId, router]);

  const busy = status.kind === "uploading" || removing;

  return (
    <div className="flex flex-col gap-4">
      {audio ? (
        <div className="flex flex-col gap-3 pixel-box border p-4">
          <WaveformPlayer
            // A new file is a new player, with its own position and length.
            key={audio.id}
            trackId={trackId}
            artworkUrl={artworkUrl}
            src={trackAudioSrc(trackId, audio)}
            title={trackTitle}
            peaks={audio.peaks}
            durationMs={audio.durationMs}
            highlightSeconds={highlight?.seconds ?? null}
            highlightLabel={highlight?.label}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span className="min-w-0 truncate" dir="auto">
              {t("fileInfo", {
                name: audio.originalName,
                size: (audio.sizeBytes / (1024 * 1024)).toFixed(1),
              })}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                {t("replace")}
              </Button>
              <HoldButton
                variant="ghost"
                size="sm"
                pending={removing}
                disabled={busy}
                hint={t("removeHint")}
                question={t("removeConfirm")}
                onShortPress={() => setLetGo(true)}
                onHold={() => {
                  setLetGo(false);
                  startRemoving(() => removeTrackAudioAction(trackId));
                }}
              >
                {t("remove")}
              </HoldButton>
            </div>
          </div>
          <p role="status" className="text-sm text-muted-foreground empty:hidden">
            {letGo ? t("removeHint") : null}
          </p>
          {audio.streamSizeBytes === null ? null : (
            <p className="text-sm text-muted-foreground">
              {t("streamCopy", { size: (audio.streamSizeBytes / MB).toFixed(1) })}
            </p>
          )}
        </div>
      ) : null}

      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-2 border-2 border-dashed border-border px-4 text-center transition-colors hover:bg-accent/50 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
          audio ? "sr-only" : "py-10",
          dragging && "border-waveform-played bg-accent/50",
        )}
      >
        <PixelIcon name="upload" className="size-6 text-signal" />
        <span className="font-medium">{audio ? t("replace") : t("drop")}</span>
        <span className="text-sm text-muted-foreground">{t("formats")}</span>
        <input
          ref={input}
          id={inputId}
          type="file"
          accept={ACCEPT}
          disabled={busy}
          className="sr-only"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void upload(file);
          }}
        />
      </label>

      {status.kind === "uploading" ? (
        <div className="flex flex-col gap-1" role="status">
          <progress
            value={status.percent}
            max={100}
            aria-label={t("uploading")}
            className="h-2 w-full overflow-hidden rounded-full accent-waveform-played"
          />
          <span className="text-sm text-muted-foreground">
            {status.percent < 100 ? t("progress", { percent: status.percent }) : t("processing")}
          </span>
        </div>
      ) : null}
      {status.kind === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${status.error}`, { limit: limitText })}
        </p>
      ) : null}
      {storage.limitBytes !== null ? (
        <p className="text-sm text-muted-foreground">
          {t("storage", {
            used: usedText,
            limit: limitText,
          })}
        </p>
      ) : null}
    </div>
  );
}
