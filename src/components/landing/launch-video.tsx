import { getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";
import { LaunchVideoPlayer } from "./launch-video-player";

/** Served from public/launch, never from a video host: the home page loads nothing from outside. */
export const LAUNCH_VIDEO_SRC = "/launch/linktrack-launch.mp4";
export const LAUNCH_VIDEO_POSTER = "/launch/linktrack-launch-poster.jpg";

/**
 * The launch video in a phone frame. It never starts by itself (so it also
 * respects reduced motion), loads nothing until it is played, and starts muted.
 * It loads nothing from outside, so the page needs no CSP change for it.
 */
export async function LaunchVideo({ className }: { className?: string }) {
  const t = await getTranslations("home.video");
  return (
    <figure className={cn("flex flex-col items-center gap-3", className)}>
      <div className="w-full max-w-52 md:max-w-60 rounded-[2rem] border-4 border-border bg-black p-1.5 shadow-[8px_8px_0_0_var(--signal)]">
        <LaunchVideoPlayer
          src={LAUNCH_VIDEO_SRC}
          poster={LAUNCH_VIDEO_POSTER}
          label={t("label")}
          play={t("play")}
          unsupported={t("unsupported")}
          describedBy="launch-video-description"
        />
      </div>
      <figcaption className="font-pixel text-sm text-muted-foreground">{t("caption")}</figcaption>
      <p id="launch-video-description" className="sr-only">
        {t("description")}
      </p>
    </figure>
  );
}
