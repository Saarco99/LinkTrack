"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { ArtistAvatar } from "@/components/artist-avatar";
import { HoldButton } from "@/components/hold-button";
import { Button } from "@/components/ui/button";
import { cropSquare, pictureLimits, pictureZoom } from "@/server/domain/artist-picture";
import { removePictureAction } from "./actions";

type PictureError = "not_image" | "unreadable" | "too_large" | "empty" | "not_found" | "failed";

type Photo = { image: HTMLImageElement; url: string };

/** Opens the chosen file as an image. HEIC opens wherever the browser can show it (Safari). */
async function openPhoto(file: File): Promise<Photo | null> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) throw new Error("empty image");
    return { image, url };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Re-encodes what the canvas shows. This also drops the photo's EXIF data,
 * such as the camera and the GPS position where it was taken: only pixels
 * leave the browser. Browsers that cannot write WebP fall back to JPEG.
 */
async function encode(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const webp = await toBlob(canvas, "image/webp", 0.9);
  if (webp?.type === "image/webp") return webp;
  const jpeg = await toBlob(canvas, "image/jpeg", 0.9);
  return jpeg?.type === "image/jpeg" ? jpeg : null;
}

async function send(blob: Blob): Promise<{ ok: true } | { ok: false; error: PictureError }> {
  try {
    const response = await fetch("/api/profile/picture", {
      method: "PUT",
      headers: { "content-type": blob.type },
      body: blob,
    });
    if (response.status === 201) return { ok: true };
    const body = (await response.json().catch(() => ({}))) as { error?: PictureError };
    return { ok: false, error: body.error ?? "failed" };
  } catch {
    return { ok: false, error: "failed" };
  }
}

export function PictureEditor({ name, pictureId }: { name: string; pictureId: string | null }) {
  const t = useTranslations("profile.picture");
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [error, setError] = useState<PictureError | null>(null);
  const [notice, setNotice] = useState<"saved" | "removed" | "removeHint" | null>(null);
  const [removing, startRemoving] = useTransition();

  // The object URL lives as long as the editor shows the photo.
  useEffect(() => (photo ? () => URL.revokeObjectURL(photo.url) : undefined), [photo]);

  const choose = async (file: File) => {
    setError(null);
    setNotice(null);
    if (file.type !== "" && !file.type.startsWith("image/")) return setError("not_image");
    const opened = await openPhoto(file);
    if (!opened) return setError("unreadable");
    setPhoto(opened);
  };

  const busy = removing || photo !== null;

  return (
    <section aria-labelledby="picture-heading" className="flex flex-col gap-3">
      <h2 id="picture-heading" className="text-base font-medium">
        {t("heading")}
      </h2>
      <div className="flex flex-wrap items-center gap-4">
        <ArtistAvatar name={name} pictureId={pictureId} size="xl" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-sm text-muted-foreground">{t("hint")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {pictureId ? t("change") : t("add")}
            </Button>
            {pictureId ? (
              <HoldButton
                variant="ghost"
                size="sm"
                pending={removing}
                disabled={busy}
                hint={t("removeHint")}
                question={t("removeConfirm")}
                onShortPress={() => setNotice("removeHint")}
                onHold={() => {
                  setError(null);
                  setNotice(null);
                  startRemoving(async () => {
                    await removePictureAction();
                    setNotice("removed");
                  });
                }}
              >
                {t("remove")}
              </HoldButton>
            ) : null}
          </div>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        // image/* lets iPhones offer the photo library; HEIC arrives as JPEG.
        accept="image/*"
        aria-label={t("choose")}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void choose(file);
        }}
      />

      {photo ? (
        <Cropper
          key={photo.url}
          photo={photo}
          onCancel={() => setPhoto(null)}
          onSaved={() => {
            setPhoto(null);
            setNotice("saved");
            router.refresh();
          }}
          onError={(failure) => setError(failure)}
        />
      ) : null}

      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {notice ? t(notice) : null}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      ) : null}
    </section>
  );
}

function Cropper({
  photo,
  onCancel,
  onSaved,
  onError,
}: {
  photo: Photo;
  onCancel: () => void;
  onSaved: () => void;
  onError: (error: PictureError) => void;
}) {
  const t = useTranslations("profile.picture");
  const hintId = useId();
  const zoomId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ pointerX: number; pointerY: number; x: number; y: number } | null>(null);
  const { image } = photo;
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  const [zoom, setZoom] = useState<number>(pictureZoom.min);
  const [center, setCenter] = useState({ x: size.width / 2, y: size.height / 2 });
  const [saving, setSaving] = useState(false);
  const crop = cropSquare(size, zoom, center);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      crop.x,
      crop.y,
      crop.side,
      crop.side,
      0,
      0,
      pictureLimits.sizePx,
      pictureLimits.sizePx,
    );
  }, [image, crop.x, crop.y, crop.side]);

  /** Keeps the centre where the square really is, so moving back starts from the edge. */
  const moveTo = (x: number, y: number, nextZoom = zoom) => {
    const next = cropSquare(size, nextZoom, { x, y });
    setCenter({ x: next.x + next.side / 2, y: next.y + next.side / 2 });
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerX: event.clientX, pointerY: event.clientY, ...center };
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const start = drag.current;
    if (!start) return;
    // Screen pixels to photo pixels; the photo follows the finger.
    const scale = crop.side / event.currentTarget.clientWidth;
    moveTo(
      start.x - (event.clientX - start.pointerX) * scale,
      start.y - (event.clientY - start.pointerY) * scale,
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const step = crop.side * 0.05;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      moveTo(center.x + move[0], center.y + move[1]);
      return;
    }
    const zoomStep = {
      "+": pictureZoom.step * 4,
      "=": pictureZoom.step * 4,
      "-": -pictureZoom.step * 4,
    }[event.key];
    if (zoomStep !== undefined) {
      event.preventDefault();
      const next = Math.min(Math.max(zoom + zoomStep, pictureZoom.min), pictureZoom.max);
      setZoom(next);
      moveTo(center.x, center.y, next);
    }
  };

  const save = async () => {
    if (!canvas.current) return;
    setSaving(true);
    const blob = await encode(canvas.current);
    if (!blob) {
      setSaving(false);
      return onError("unreadable");
    }
    if (blob.size > pictureLimits.maxBytes) {
      setSaving(false);
      return onError("too_large");
    }
    const result = await send(blob);
    setSaving(false);
    if (!result.ok) return onError(result.error);
    onSaved();
  };

  return (
    <div className="flex flex-col gap-4 pixel-box border bg-card p-4">
      <p id={hintId} className="text-sm text-muted-foreground">
        {t("cropHint")}
      </p>
      <canvas
        ref={canvas}
        width={pictureLimits.sizePx}
        height={pictureLimits.sizePx}
        role="img"
        tabIndex={0}
        aria-label={t("preview")}
        aria-describedby={hintId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={onKeyDown}
        className="aspect-square w-full max-w-64 cursor-grab touch-none bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:cursor-grabbing"
      />
      <div className="flex max-w-64 flex-col gap-1">
        <label htmlFor={zoomId} className="text-sm">
          {t("zoom")}
        </label>
        <input
          id={zoomId}
          type="range"
          min={pictureZoom.min}
          max={pictureZoom.max}
          step={pictureZoom.step}
          value={zoom}
          onChange={(event) => {
            const next = Number(event.currentTarget.value);
            setZoom(next);
            moveTo(center.x, center.y, next);
          }}
          className="accent-primary"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" pending={saving} onClick={() => void save()}>
          {saving ? t("saving") : t("save")}
        </Button>
        <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
