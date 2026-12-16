"use client";

import { useImageFailure } from "@/components/use-image-failure";

/** Served by /l/{token}/artwork. Hidden when the image host does not deliver. */
export function ArtworkImage({ src, alt }: { src: string; alt: string }) {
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
      className="size-40 shrink-0 rounded-lg object-cover"
      onError={onError}
    />
  );
}
