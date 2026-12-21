import { cn } from "@/lib/utils";

/**
 * The picture behind a listening page: the track's artwork, blurred, or the
 * artist's own picture. A layer in the page's colour lies over it, as strong
 * as `--backdrop-tint` says (domain/listening-style.ts), so every word on the
 * page stays readable whatever the picture shows. Same-origin files only, and
 * classes instead of a style attribute, which the page's CSP refuses.
 */
export function ListenBackdrop({ src, blur }: { src: string; blur: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {/* eslint-disable-next-line @next/next/no-img-element -- next/image sets an inline style */}
      <img
        src={src}
        alt=""
        className={cn("size-full object-cover", blur && "scale-125 blur-2xl")}
      />
      <div className="absolute inset-0 bg-background opacity-(--backdrop-tint)" />
    </div>
  );
}
