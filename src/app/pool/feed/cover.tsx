"use client";

import { useEffect, useRef, useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { useImageFailure } from "@/components/use-image-failure";

/** The square in the middle of a slide. `onPicture` hears of the artwork once it can be drawn. */
export function Cover({
  src,
  onPicture,
}: {
  src: string | null;
  onPicture: (picture: HTMLImageElement) => void;
}) {
  const { failed, ref, onError } = useImageFailure();
  if (src === null || failed) {
    return (
      <span className="grid size-full place-items-center bg-muted text-muted-foreground">
        <PixelIcon name="disc" className="size-2/5" />
      </span>
    );
  }
  return (
    // The artwork comes from this server already, and the optimizer would keep a copy of it.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={(image) => {
        ref(image);
        // Loaded before React listened for it.
        if (image?.complete && image.naturalWidth > 0) onPicture(image);
      }}
      src={src}
      alt=""
      draggable={false}
      className="size-full object-cover"
      onLoad={(event) => onPicture(event.currentTarget)}
      onError={onError}
    />
  );
}

/** Squares across the slide: few on a phone, more where it is wide. */
const COLUMNS = { narrow: 9, wide: 22 };
const WIDE_FROM_PX = 768;

/** The artwork as a few large squares, behind everything on the slide. */
export function CoverSquares({ picture }: { picture: HTMLImageElement | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !picture) return;
    const paint = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (width === 0 || height === 0) return;
      const columns = width >= WIDE_FROM_PX ? COLUMNS.wide : COLUMNS.narrow;
      const rows = Math.max(1, Math.round((columns * height) / width));
      if (canvas.width === columns && canvas.height === rows) return;
      canvas.width = columns;
      canvas.height = rows;
      const context = canvas.getContext("2d");
      if (!context) return;
      const { naturalWidth, naturalHeight } = picture;
      const scale = Math.min(naturalWidth / columns, naturalHeight / rows);
      const [cutWidth, cutHeight] = [columns * scale, rows * scale];
      context.imageSmoothingQuality = "high";
      context.drawImage(
        picture,
        (naturalWidth - cutWidth) / 2,
        (naturalHeight - cutHeight) / 2,
        cutWidth,
        cutHeight,
        0,
        0,
        columns,
        rows,
      );
    };
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [picture]);
  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="absolute inset-0 -z-20 size-full [image-rendering:pixelated]"
    />
  );
}

/** The picture of a slide, once it is there. */
export const usePicture = () => useState<HTMLImageElement | null>(null);
