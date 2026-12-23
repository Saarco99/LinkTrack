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
  // The button goes away once it plays, so keyboard focus moves to the controls.
  useEffect(() => {
    if (started) video.current?.focus();
  }, [started]);
  return (
    <div className="relative">
      <video
        ref={video}
        className="aspect-9/16 w-full rounded-[1.5rem] bg-black"
        src={src}
        poster={poster}
        preload="none"
        controls={started || !hydrated}
        // Safari focuses a video only when it has a tab index.
        tabIndex={-1}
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
