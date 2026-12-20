"use client";

import { useImageFailure } from "@/components/use-image-failure";
import { cn } from "@/lib/utils";

/** Served by /l/{token}/artwork. Hidden when the image host does not deliver. */
export function ArtworkImage({
  src,
  alt,
  size = "lg",
}: {
  src: string;
  alt: string;
  /** Small beside each track of a release. */
  size?: "sm" | "lg";
}) {
  const { failed, ref, onError } = useImageFailure();
  if (failed) return null;
  return (
    // next/image adds an inline style attribute, which the listening page's
    // CSP refuses; the image is already proxied, so the optimizer adds nothing.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt={alt}
      width={160}
      height={160}
      className={cn(
        "shrink-0 rounded-lg object-cover",
        size === "lg" ? "size-40" : "size-11 rounded-md",
      )}
      onError={onError}
    />
  );
}
