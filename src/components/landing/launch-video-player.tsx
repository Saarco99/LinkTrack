"use client";

import { useEffect, useRef, useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { useHydrated } from "@/components/use-hydrated";

/**
 * The video with one big play button over the poster. The browser's own
 * controls appear once it plays: before that they only add clutter, and some
 * browsers draw a loading ring over a poster that has not loaded anything.
 * Until the page is hydrated (or with JavaScript off) the button cannot work,
 * so the browser's controls show instead.
 */
export function LaunchVideoPlayer({
  src,
  poster,
  label,
  play,
  unsupported,
  describedBy,
}: {
  src: string;
  poster: string;
  label: string;
  play: string;
  unsupported: string;
  describedBy: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const hydrated = useHydrated();
  const [started, setStarted] = useState(false);
  // Played with the browser's controls before the page was hydrated: React
  // missed that play event, so the button must not come back over the video.
  useEffect(() => {
    if (hydrated && video.current && !video.current.paused) setStarted(true);
  }, [hydrated]);
  // The button goes away once it plays, so keyboard focus moves to the controls.
  useEffect(() => {
    if (started) video.current?.focus();
  }, [started]);
  const controls = started || !hydrated;
  return (
    <div className="relative">
      <video
        ref={video}
        className="aspect-9/16 w-full rounded-[1.5rem] bg-black"
        src={src}
        poster={poster}
        preload="none"
        controls={controls}
        // In the tab order whenever its controls show (Safari also needs a tab
        // index to focus it); while the button stands in for them, only the
        // button is.
        tabIndex={controls ? 0 : -1}
        muted
        playsInline
        aria-label={label}
        aria-describedby={describedBy}
        onPlay={() => setStarted(true)}
      >
        {unsupported}
      </video>
      {hydrated && !started ? (
        <button
          type="button"
          onClick={() => {
            // Refused (no supported format, or blocked): keep the button.
            video.current?.play().catch(() => setStarted(false));
          }}
          aria-label={play}
          className="pop-hover pixel-box absolute top-[78%] left-1/2 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center bg-primary text-primary-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <PixelIcon name="play" className="size-7 translate-x-0.5" />
        </button>
      ) : null}
    </div>
  );
}
