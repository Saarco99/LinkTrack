"use client";

import { PixelIcon } from "@/components/pixel/icons";
import { useImageFailure } from "@/components/use-image-failure";

/** The artwork beside a track in a list, or a disc where there is none to show. */
export function SmallCover({ src }: { src: string | null }) {
  const { failed, ref, onError } = useImageFailure();
  if (src === null || failed) {
    return (
      <span
        aria-hidden
        className="grid size-16 shrink-0 place-items-center bg-muted text-muted-foreground"
      >
        <PixelIcon name="disc" className="size-2/5" />
      </span>
    );
  }
  return (
    // The artwork comes from this server already, and the optimizer would keep a copy of it.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt=""
      width={64}
      height={64}
      loading="lazy"
      decoding="async"
      className="size-16 shrink-0 object-cover"
      onError={onError}
    />
  );
}
