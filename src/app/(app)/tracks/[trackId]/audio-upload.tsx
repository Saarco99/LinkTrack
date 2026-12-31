"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition, type DragEvent } from "react";
import { PreparingRefresh } from "@/components/audio/preparing-refresh";
import { waveformOf } from "@/components/audio/waveform-of";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import { HoldButton } from "@/components/hold-button";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { UploadBar } from "@/components/uploads/upload-widget";
import { uploads, useUploads } from "@/components/uploads/uploads";
import { cn } from "@/lib/utils";
import { AUDIO_ACCEPT, audioFormatOf, audioLimits, isLegacyWaveform } from "@/server/domain/audio";
import { listenerPlaybackOf, playbackOf, trackAudioSrc } from "@/server/domain/stream-copy";
import {
  canRetry,
  isRunning,
  uploadProblem,
  type UploadFailure,
} from "@/server/domain/upload-queue";
import type { TrackAudioView } from "@/server/repositories/track-audio";
import type { StorageUsage } from "@/server/services/track-audio";
import { removeTrackAudioAction, saveWaveformAction } from "../actions";
import { EmptyPageQuestion, useFocusBack } from "../empty-page-question";

const MB = 1024 * 1024;

/** Sizes as the artist reads them: MB below 1 GB, GB from there. */
function sizeLabel(bytes: number): { amount: string; unit: "MB" | "GB" } {
  if (bytes >= 1024 * MB) {
    return { amount: (bytes / (1024 * MB)).toFixed(1).replace(/\.0$/, ""), unit: "GB" };
  }
  return { amount: String(Math.ceil(bytes / MB)), unit: "MB" };
}

/** A FLAC only grows when it is unpacked, so this one is past what `waveformOf` takes. */
const tooLargeToDraw = (audio: TrackAudioView) =>
  audioFormatOf(audio.contentType) === "flac" && audio.sizeBytes > audioLimits.maxBrowserSoundBytes;

export function AudioUpload({
  trackId,
  trackTitle,
  artworkUrl,
  audio,
  highlight,
  storage,
  downloads,
  hasStreamLink,
}: {
  trackId: string;
  trackTitle: string;
  artworkUrl: string | null;
  audio: TrackAudioView | null;
  highlight: { seconds: number; label: string } | null;
  storage: StorageUsage;
  /** How a FLAC or AIFF leaves; null when people download another file, from a link. */
  downloads: "wav" | "original" | null;
  /** The track has a link that listeners hear while the file cannot be played. */
  hasStreamLink: boolean;
}) {
  const t = useTranslations("tracks.audio");
  const router = useRouter();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  /** A file refused before it was sent. */
  const [refused, setRefused] = useState<UploadFailure | null>(null);
  const [dragging, setDragging] = useState(false);
  const [removing, startRemoving] = useTransition();
  const [letGo, setLetGo] = useState(false);
  /** People still wait for a message, and this file is all they would hear: asked first. */
  const [asked, setAsked] = useState<{ audioId: string; people: number } | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const giveFocusBack = useFocusBack(removeButton);

  const current = useUploads().find((upload) => upload.trackId === trackId);
  const uploading = current !== undefined && isRunning(current);
  const problem = refused ?? (current?.phase === "failed" ? current.error : null);

  const upload = (file: File) => {
    if (uploading) return;
    const error = uploadProblem(file, { ...storage, replacingBytes: audio?.sizeBytes ?? 0 });
    setRefused(error);
    if (error) return;
    uploads.add({ trackId, trackTitle, limitBytes: storage.limitBytes }, file);
  };

  const remove = (audioId: string, agreedPeople: number) =>
    startRemoving(async () => {
      const result = await removeTrackAudioAction(trackId, agreedPeople);
      setAsked(result.status === "confirm" ? { audioId, people: result.people } : null);
    });

  const used = sizeLabel(storage.usedBytes);
  const limit = sizeLabel(storage.limitBytes ?? 0);
  const usedText = `${used.amount} ${used.unit}`;
  const limitText = `${limit.amount} ${limit.unit}`;

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) upload(file);
  };

  // Waveforms saved in an older format draw as a flat block on loud tracks.
  // The artist's own browser redraws them once from the stored file, as an
  // upload would, so nobody has to upload again.
  const redrawn = useRef<string | null>(null);
  useEffect(() => {
    // A running upload is about to save its own waveform.
    if (!audio || uploading || redrawn.current === audio.id) return;
    if (audio.peaks !== null && !isLegacyWaveform(audio.peaks)) return;
    // What the browser could not draw as it was uploaded, the worker does; and
    // a file too large to unpack here need not come all the way back for that.
    const unpacked =
      audioFormatOf(audio.contentType) === "wav" || listenerPlaybackOf(audio) !== "preparing";
    if (!unpacked || tooLargeToDraw(audio)) return;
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
  }, [audio, trackId, router, uploading]);

  // The copy listeners wait for can arrive while the artist plays the file: a new
  // address would stop the sound, so the player keeps the one it started with.
  const [played, setPlayed] = useState<{ audioId: string; src: string } | null>(null);
  if (audio && playbackOf(audio) === "ready" && played?.audioId !== audio.id) {
    setPlayed({ audioId: audio.id, src: trackAudioSrc(trackId, audio) });
  }

  const busy = uploading || removing;
  const playback = audio ? playbackOf(audio) : null;
  const forListeners = audio ? listenerPlaybackOf(audio) : null;
  const format = audio ? audioFormatOf(audio.contentType) : null;
  // About this file only, not one that took its place.
  const question = asked && asked.audioId === audio?.id ? asked : null;
  const packed = format === "flac" || format === "aiff";

  return (
    <div className="flex flex-col gap-4">
      {audio ? (
        <div className="flex flex-col gap-3 pixel-box border p-4">
          <PreparingRefresh active={forListeners === "preparing"} />
          {playback === "ready" ? (
            <WaveformPlayer
              // A new file is a new player, with its own position and length.
              key={audio.id}
              trackId={trackId}
              artworkUrl={artworkUrl}
              src={played?.audioId === audio.id ? played.src : trackAudioSrc(trackId, audio)}
              title={trackTitle}
              peaks={audio.peaks}
              durationMs={audio.durationMs}
              highlightSeconds={highlight?.seconds ?? null}
              highlightLabel={highlight?.label}
            />
          ) : (
            <p
              role={playback === "failed" ? "alert" : "status"}
              className={playback === "failed" ? "text-sm text-destructive" : "text-sm"}
            >
              {t(playback === "failed" ? "copyFailed" : "preparing")}
            </p>
          )}
          {playback === "ready" && forListeners !== "ready" ? (
            <p
              role={forListeners === "failed" ? "alert" : "status"}
              className={forListeners === "failed" ? "text-sm text-destructive" : "text-sm"}
            >
              {t(forListeners === "failed" ? "listenersFailed" : "listenersWait")}
            </p>
          ) : null}
          {forListeners !== "ready" && hasStreamLink ? (
            <p className="text-sm text-muted-foreground">
              {t(forListeners === "failed" ? "linkInstead" : "linkMeanwhile")}
            </p>
          ) : null}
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
                ref={removeButton}
                variant="ghost"
                size="sm"
                pending={removing && !question}
                disabled={busy || question !== null}
                hint={t("removeHint")}
                question={t("removeConfirm")}
                onShortPress={() => setLetGo(true)}
                onHold={() => {
                  setLetGo(false);
                  remove(audio.id, 0);
                }}
              >
                {t("remove")}
              </HoldButton>
            </div>
          </div>
          {question ? (
            <EmptyPageQuestion
              key={question.people}
              question={t("ask.question", { track: trackTitle })}
              buttons={
                <>
                  <Button
                    type="button"
                    pending={removing}
                    disabled={busy}
                    onClick={() => remove(question.audioId, question.people)}
                  >
                    {t("ask.yes")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={removing}
                    onClick={() => {
                      setAsked(null);
                      giveFocusBack();
                    }}
                  >
                    {t("ask.no")}
                  </Button>
                </>
              }
            >
              <p className="text-signal">{t("ask.people", { people: question.people })}</p>
              <p>{t("ask.then")}</p>
              <p>{t("ask.otherFile", { button: t("replace") })}</p>
            </EmptyPageQuestion>
          ) : null}
          <p role="status" className="text-sm text-muted-foreground empty:hidden">
            {letGo ? t("removeHint") : null}
          </p>
          {audio.streamSizeBytes === null ? null : (
            <p className="text-sm text-muted-foreground">
              {t(packed ? "streamCopyOnly" : "streamCopy", {
                size: (audio.streamSizeBytes / MB).toFixed(1),
              })}
            </p>
          )}
          {packed && downloads ? (
            <p className="text-sm text-muted-foreground">
              {t(downloads === "wav" ? "downloadsAsWav" : "downloadsOriginal")}
            </p>
          ) : null}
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
          accept={AUDIO_ACCEPT}
          disabled={busy}
          className="sr-only"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) upload(file);
          }}
        />
      </label>

      {uploading ? (
        <div className="flex flex-col gap-2">
          <UploadBar upload={current} label={t("uploading")} className="h-3" />
          <p className="text-sm text-muted-foreground">
            {current.phase === "waiting"
              ? t("waiting")
              : current.phase === "finishing"
                ? t("processing")
                : t("progress", { percent: current.percent })}
          </p>
          <p className="text-sm text-muted-foreground">{t("leave")}</p>
        </div>
      ) : null}
      {problem ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-destructive">
            {t(`errors.${problem}`, { limit: limitText })}
          </p>
          {refused === null && current && canRetry(current) ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => uploads.retry(current.id)}
            >
              {t("retry")}
            </Button>
          ) : null}
        </div>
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
