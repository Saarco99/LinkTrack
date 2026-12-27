import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import type { SilentTrack } from "@/server/repositories/campaigns";
import { trackLabel } from "./labels";

/** Why the campaign cannot be approved yet, with the way to each silent track. */
export async function NothingToPlay({
  tracks,
  isRelease,
}: {
  tracks: readonly SilentTrack[];
  isRelease: boolean;
}) {
  if (tracks.length === 0) return null;
  const t = await getTranslations("campaigns.nothingToPlay");
  return (
    <Alert className="max-w-2xl">
      <TriangleAlert aria-hidden />
      <AlertTitle>{isRelease ? t("release", { count: tracks.length }) : t("track")}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <span>{t("why")}</span>
        <span className="flex flex-wrap gap-2">
          {tracks.map((track) => (
            <Link
              key={track.id}
              href={`/tracks/${track.id}#audio-heading`}
              className={buttonVariants({
                variant: "outline",
                className: "h-auto min-h-11 max-w-full whitespace-normal",
              })}
            >
              {isRelease ? t("addTo", { track: trackLabel(track.title, track.version) }) : t("add")}
            </Link>
          ))}
        </span>
      </AlertDescription>
    </Alert>
  );
}
