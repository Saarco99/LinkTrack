"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref } from "react";
import { PreparingRefresh } from "@/components/audio/preparing-refresh";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import { Button } from "@/components/ui/button";
import { bestMomentInside } from "@/lib/best-moment";
import { SOUNDCLOUD_WIDGET_API_URL } from "@/lib/soundcloud-widget";
import { ListenTracker, type BeaconBatch, type BeaconSource } from "./listen-tracker";
import { useListenVisit } from "./listen-visit";
import { useOpenedPlayer } from "./use-opened-player";

/** While something is new (listening time, a milestone), it goes out this often. */
const FLUSH_INTERVAL_MS = 10_000;

export type Player =
  | { kind: "soundcloud"; src: string }
  | {
      kind: "audio";
      src: string;
      peaks: number[] | null;
      durationMs: number | null;
      preload?: "metadata";
    }
  /** Nothing browsers can play yet: the worker is making a copy. */
  | { kind: "preparing"; durationMs: number | null }
  | { kind: "none" }
  | { kind: "used_up" };

interface ProgressEvent {
  currentPosition: number;
}

/** The parts of the SoundCloud Widget API this page uses. */
interface SoundCloudWidget {
  bind(event: string, listener: (event: ProgressEvent) => void): void;
  getDuration(callback: (durationMs: number) => void): void;
  seekTo(positionMs: number): void;
  play(): void;
  pause(): void;
}

/** Lets a release's track list start and stop whichever player is on screen. */
export interface PlayerControls {
  play(): void;
  pause(): void;
}

interface SoundCloudApi {
  Widget: ((iframe: HTMLIFrameElement) => SoundCloudWidget) & {
    Events: Record<"READY" | "PLAY" | "PAUSE" | "FINISH" | "PLAY_PROGRESS" | "SEEK", string>;
  };
}

declare global {
  interface Window {
    SC?: SoundCloudApi;
  }
}

let widgetApi: Promise<SoundCloudApi> | undefined;

/**
 * Loads SoundCloud's official Widget API once. The CSP allows it through
 * 'strict-dynamic': this script was itself loaded with the page's nonce.
 */
function loadWidgetApi(): Promise<SoundCloudApi> {
  widgetApi ??= new Promise((resolve, reject) => {
    if (window.SC) return resolve(window.SC);
    const script = document.createElement("script");
    script.src = SOUNDCLOUD_WIDGET_API_URL;
    script.async = true;
    script.onload = () => (window.SC ? resolve(window.SC) : reject(new Error("no SC global")));
    script.onerror = () => {
      widgetApi = undefined;
      reject(new Error("widget API did not load"));
    };
    document.head.append(script);
  });
  return widgetApi;
}

/**
 * Sends batches from the tracker: with fetch while the page is open, and with
 * sendBeacon when it is hidden or closed, which outlives the page.
 */
/** `basePath` is the page's own address, `/l/{token}` or `/c/{token}`. */
export function useBeacons<Source extends BeaconSource>(basePath: string, create: () => Source) {
  const [tracker] = useState(create);

  useEffect(() => {
    const url = `${basePath}/beacon`;
    const visible = () => document.visibilityState === "visible";
    const send = (batch: BeaconBatch, final: boolean) => {
      const body = JSON.stringify(batch);
      if (final) {
        if (navigator.sendBeacon(url, new Blob([body], { type: "text/plain" }))) {
          tracker.confirm(batch);
        }
        return;
      }
      fetch(url, {
        method: "POST",
        body,
        keepalive: true,
        headers: { "content-type": "text/plain" },
      })
        .then((response) => {
          if (response.ok) tracker.confirm(batch);
        })
        .catch(() => undefined);
    };
    const flush = (final: boolean) => {
      for (const batch of tracker.takeBatches(visible())) send(batch, final);
    };

    const onVisibility = () => {
      if (visible()) {
        tracker.pageVisible();
        flush(false);
      } else {
        flush(true);
      }
    };
    const onPageHide = () => flush(true);

    if (visible()) {
      tracker.pageVisible();
      flush(false);
    }
    const timer = window.setInterval(() => flush(false), FLUSH_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      flush(true);
    };
  }, [basePath, tracker]);

  return tracker;
}

export function ListeningPlayer({
  basePath,
  player: latestPlayer,
  trackName,
  artist,
  artworkUrl,
  highlight,
}: {
  basePath: string;
  player: Player;
  trackName: string;
  artist: string | null;
  artworkUrl: string | null;
  /** The "best moment", in seconds and as shown (m:ss). */
  highlight: { seconds: number; label: string } | null;
}) {
  const visit = useListenVisit();
  const tracker = useBeacons(basePath, () => new ListenTracker(visit));
  const player = useOpenedPlayer(latestPlayer);
  return (
    <>
      <PreparingRefresh active={player.kind === "preparing"} />
      <TrackPlayer
        player={player}
        tracker={tracker}
        trackName={trackName}
        artist={artist}
        artworkUrl={artworkUrl}
        highlight={highlight}
      />
    </>
  );
}

/** What stands in place of a player that has nothing to play. */
const SILENT_TEXT = { preparing: "preparing", none: "noAudio", used_up: "usedUp" } as const;

/** The player of one track, whichever service hosts its sound. */
export function TrackPlayer({
  player,
  tracker,
  trackName,
  artist,
  artworkUrl,
  highlight,
  controls,
  onPlayingChange,
  onEnded,
  onPreviousTrack = null,
  onNextTrack = null,
}: {
  player: Player;
  tracker: ListenTracker;
  trackName: string;
  artist: string | null;
  artworkUrl: string | null;
  /** Lock screen buttons of a release; null where there is no such track. */
  onPreviousTrack?: (() => void) | null;
  onNextTrack?: (() => void) | null;
  highlight: { seconds: number; label: string } | null;
  controls?: Ref<PlayerControls>;
  onPlayingChange?: (playing: boolean) => void;
  /** The track played to its end, by itself. */
  onEnded?: () => void;
}) {
  const t = useTranslations("listen.player");
  if (player.kind === "soundcloud") {
    return (
      <SoundCloudPlayer
        src={player.src}
        tracker={tracker}
        trackName={trackName}
        highlight={highlight}
        controls={controls}
        onPlayingChange={onPlayingChange}
        onEnded={onEnded}
      />
    );
  }
  if (player.kind === "audio") {
    return (
      <WaveformPlayer
        src={player.src}
        title={trackName}
        artist={artist}
        artworkUrl={artworkUrl}
        onPreviousTrack={onPreviousTrack}
        onNextTrack={onNextTrack}
        peaks={player.peaks}
        durationMs={player.durationMs}
        highlightSeconds={highlight?.seconds ?? null}
        highlightLabel={highlight?.label}
        controls={controls}
        preload={player.preload}
        onPlay={(positionMs) => {
          tracker.play(positionMs, Date.now());
          onPlayingChange?.(true);
        }}
        onProgress={(positionMs, durationMs) =>
          tracker.progress(positionMs, durationMs, Date.now(), player.durationMs)
        }
        onSeek={(positionMs) => tracker.seek(positionMs, Date.now())}
        onPause={() => {
          tracker.pause();
          onPlayingChange?.(false);
        }}
        onEnded={() => {
          tracker.finish();
          onPlayingChange?.(false);
          onEnded?.();
        }}
      />
    );
  }
  return <p className="text-sm text-muted-foreground">{t(SILENT_TEXT[player.kind])}</p>;
}

interface SoundCloudPlayerProps {
  src: string;
  tracker: ListenTracker;
  trackName: string;
  highlight: { seconds: number; label: string } | null;
  controls?: Ref<PlayerControls>;
  onPlayingChange?: (playing: boolean) => void;
  onEnded?: () => void;
}

function SoundCloudPlayer({
  src,
  tracker,
  trackName,
  highlight,
  controls,
  onPlayingChange,
  onEnded,
}: SoundCloudPlayerProps) {
  const t = useTranslations("listen.player");
  const frame = useRef<HTMLIFrameElement>(null);
  const [widget, setWidget] = useState<SoundCloudWidget | null>(null);
  const [failed, setFailed] = useState(false);
  /** Known once SoundCloud's player is ready. */
  const [lengthMs, setLengthMs] = useState<number | null>(null);
  /** Asked to play before SoundCloud's player was there. */
  const playWhenReady = useRef(false);
  const playingChanged = useEffectEvent((playing: boolean) => onPlayingChange?.(playing));
  const ended = useEffectEvent(() => onEnded?.());

  useImperativeHandle(
    controls,
    () => ({
      play: () => {
        if (widget) widget.play();
        else playWhenReady.current = true;
      },
      pause: () => {
        playWhenReady.current = false;
        widget?.pause();
      },
    }),
    [widget],
  );

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    let cancelled = false;
    loadWidgetApi()
      .then((api) => {
        if (cancelled) return;
        const instance = api.Widget(iframe);
        const { Events } = api.Widget;
        let durationMs = 0;
        instance.bind(Events.READY, () => {
          instance.getDuration((ms) => {
            durationMs = ms;
            setLengthMs(ms);
          });
          setWidget(instance);
          if (playWhenReady.current) instance.play();
        });
        instance.bind(Events.PLAY, (event) => {
          tracker.play(event.currentPosition, Date.now());
          playingChanged(true);
        });
        instance.bind(Events.PLAY_PROGRESS, (event) =>
          tracker.progress(event.currentPosition, durationMs, Date.now()),
        );
        instance.bind(Events.SEEK, (event) => tracker.seek(event.currentPosition, Date.now()));
        instance.bind(Events.PAUSE, () => {
          tracker.pause();
          playingChanged(false);
        });
        instance.bind(Events.FINISH, () => {
          tracker.finish();
          playingChanged(false);
          ended();
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [tracker]);

  return (
    <div className="flex flex-col gap-3">
      <iframe
        ref={frame}
        src={src}
        title={t("soundcloudTitle", { track: trackName })}
        // Lets the best-moment button start playback inside the widget.
        allow="autoplay"
        className="h-[166px] w-full rounded-lg border-0"
      />
      {highlight && bestMomentInside(highlight.seconds, lengthMs) ? (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={widget === null || failed}
            onClick={() => {
              widget?.seekTo(highlight.seconds * 1000);
              widget?.play();
            }}
          >
            {t("bestMoment", { time: highlight.label })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
