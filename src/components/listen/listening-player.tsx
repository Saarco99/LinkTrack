"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import { Button } from "@/components/ui/button";
import { SOUNDCLOUD_WIDGET_API_URL } from "@/lib/soundcloud-widget";
import { ListenTracker } from "./listen-tracker";

/** While something is new (listening time, a milestone), it goes out this often. */
const FLUSH_INTERVAL_MS = 10_000;

type Player =
  | { kind: "soundcloud"; src: string }
  | { kind: "audio"; src: string; peaks: number[] | null; durationMs: number | null }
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
function useBeacons(token: string, sessionId: string) {
  const [tracker] = useState(() => new ListenTracker(sessionId));

  useEffect(() => {
    const url = `/l/${token}/beacon`;
    const visible = () => document.visibilityState === "visible";
    const flush = (final: boolean) => {
      const batch = tracker.takeBatch(visible());
      if (!batch) return;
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
  }, [token, tracker]);

  return tracker;
}

export function ListeningPlayer({
  token,
  sessionId,
  player,
  trackName,
  highlight,
}: {
  token: string;
  sessionId: string;
  player: Player;
  trackName: string;
  /** The "best moment", in seconds and as shown (m:ss). */
  highlight: { seconds: number; label: string } | null;
}) {
  const t = useTranslations("listen.player");
  const tracker = useBeacons(token, sessionId);

  if (player.kind === "soundcloud") {
    return (
      <SoundCloudPlayer
        src={player.src}
        tracker={tracker}
        trackName={trackName}
        highlight={highlight}
      />
    );
  }
  if (player.kind === "audio") {
    return (
      <WaveformPlayer
        src={player.src}
        title={trackName}
        peaks={player.peaks}
        durationMs={player.durationMs}
        highlightSeconds={highlight?.seconds ?? null}
        highlightLabel={highlight?.label}
        onPlay={(positionMs) => tracker.play(positionMs, Date.now())}
        onProgress={(positionMs, durationMs) =>
          tracker.progress(positionMs, durationMs, Date.now())
        }
        onSeek={(positionMs) => tracker.seek(positionMs, Date.now())}
        onPause={() => tracker.pause()}
        onEnded={() => tracker.finish()}
      />
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      {player.kind === "used_up" ? t("usedUp") : t("noAudio")}
    </p>
  );
}

interface SoundCloudPlayerProps {
  src: string;
  tracker: ListenTracker;
  trackName: string;
  highlight: { seconds: number; label: string } | null;
}

function SoundCloudPlayer({ src, tracker, trackName, highlight }: SoundCloudPlayerProps) {
  const t = useTranslations("listen.player");
  const frame = useRef<HTMLIFrameElement>(null);
  const [widget, setWidget] = useState<SoundCloudWidget | null>(null);
  const [failed, setFailed] = useState(false);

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
          instance.getDuration((ms) => (durationMs = ms));
          setWidget(instance);
        });
        instance.bind(Events.PLAY, (event) => tracker.play(event.currentPosition, Date.now()));
        instance.bind(Events.PLAY_PROGRESS, (event) =>
          tracker.progress(event.currentPosition, durationMs, Date.now()),
        );
        instance.bind(Events.SEEK, (event) => tracker.seek(event.currentPosition, Date.now()));
        instance.bind(Events.PAUSE, () => tracker.pause());
        instance.bind(Events.FINISH, () => tracker.finish());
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
      {highlight ? (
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
