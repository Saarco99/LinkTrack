import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { logoPlate, type ShownLogo } from "@/server/domain/listening-look";

const PLATES = { light: "bg-neutral-50 p-2", dark: "bg-neutral-950 p-2" } as const;

/**
 * The artist's logo in its own shape: a wide one gets the width, a tall one
 * the height, and a small one is not blown up. On a page it would vanish on,
 * it stands on a plate, on paper too. No hooks but useTranslations, so server
 * and client components can both use it.
 */
export function ArtistLogo({
  logo: { src, width, height, tone, background },
  artistName,
}: {
  logo: ShownLogo;
  artistName: string | null;
}) {
  const t = useTranslations("listen");
  const plate = logoPlate(tone, background);
  return (
    <span
      className={cn(
        "block w-fit max-w-full self-start",
        plate && PLATES[plate],
        tone === "light" && "print:bg-black print:p-2 print:[print-color-adjust:exact]",
      )}
    >
      {/* A same-origin file that is already small; next/image would set an inline style. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={artistName ? t("logoAlt", { artist: artistName }) : t("logoAltNoName")}
        width={width}
        height={height}
        className="block h-auto max-h-24 w-auto max-w-[min(100%,20rem)]"
      />
    </span>
  );
}
