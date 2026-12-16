"use client";

import { PixelIcon } from "@/components/pixel/icons";
import { useImageFailure } from "@/components/use-image-failure";
import { cn } from "@/lib/utils";

/** The cover, or a disc when the track has none or its image does not load. */
export function TrackArtwork({ url, className }: { url: string | null; className?: string }) {
  const { failed, ref, onError } = useImageFailure();
  const box = cn("size-16 shrink-0 rounded-lg sm:size-20", className);
  if (url && !failed) {
    return (
      // An outside image shown to the artist only; next/image would need every
      // artwork host listed in the config.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={ref}
        src={url}
        alt=""
        width={80}
        height={80}
        loading="lazy"
        onError={onError}
        className={cn(box, "object-cover")}
      />
    );
  }
  return (
    <div aria-hidden className={cn(box, "grid place-items-center bg-secondary")}>
      <PixelIcon name="disc" className="size-8 text-muted-foreground" />
    </div>
  );
}
