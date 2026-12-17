import { cn } from "@/lib/utils";
import { artistInitials, artistPicturePath } from "@/server/domain/artist-picture";

const SIZES = {
  sm: { box: "size-8", text: "text-xs", px: 32 },
  md: { box: "size-10", text: "text-sm", px: 40 },
  lg: { box: "size-16", text: "text-xl", px: 64 },
  xl: { box: "size-24", text: "text-3xl", px: 96 },
} as const;

/**
 * The artist's profile picture, or their initials on the orange accent when
 * there is none. Served from this origin, so it suits listening pages too.
 * No hooks, so server and client components can both use it.
 */
export function ArtistAvatar({
  name,
  pictureId,
  size = "md",
  className,
}: {
  name: string;
  pictureId: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const { box, text, px } = SIZES[size];
  const frame = cn("shrink-0 pixel-box border", box, className);
  if (pictureId) {
    return (
      // A same-origin file that is already 512 px; next/image would only re-encode it.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={artistPicturePath(pictureId)}
        alt={name}
        width={px}
        height={px}
        decoding="async"
        className={cn(frame, "bg-secondary object-cover")}
      />
    );
  }
  return (
    <span
      role="img"
      aria-label={name}
      className={cn(
        frame,
        text,
        "grid place-items-center bg-primary font-pixel leading-none text-primary-foreground select-none",
      )}
    >
      <span aria-hidden>{artistInitials(name)}</span>
    </span>
  );
}
