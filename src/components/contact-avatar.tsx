"use client";

import { useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";

const SIZES = { sm: "size-8", md: "size-12", lg: "size-16" } as const;

/** A contact's SoundCloud picture, or a pixel person when there is none or it does not load. */
export function ContactAvatar({
  url,
  size = "sm",
  className,
}: {
  url: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const box = cn("shrink-0", SIZES[size], className);
  if (url && !failed) {
    return (
      // An outside image shown to the artist only; next/image would need the
      // SoundCloud image host listed in the config.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        width={64}
        height={64}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn(box, "object-cover")}
      />
    );
  }
  return (
    <div aria-hidden className={cn(box, "grid place-items-center bg-secondary")}>
      <PixelIcon name="user" className="size-1/2 text-muted-foreground" />
    </div>
  );
}
