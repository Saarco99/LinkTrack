import { getTranslations } from "next-intl/server";
import { connection } from "next/server";
import { launchVideoFile } from "@/server/services/launch-video";
import { LaunchVideoPlayer } from "./launch-video-player";

/**
 * The launch video in a phone frame, from this server (src/app/launch/video),
 * never from a video host. It never starts by itself (so it also respects
 * reduced motion), loads nothing until it is played, and starts muted. Without
 * LAUNCH_VIDEO_PATH, or with its file missing, there is no video block at all.
 * That is known only where the app runs, so the check waits for a request.
 */
export async function LaunchVideo() {
  await connection();
  const file = await launchVideoFile();
  if (!file) return null;
  const t = await getTranslations("home.video");
  return (
    <figure className="flex flex-col items-center gap-3">
      <div className="w-full max-w-52 rounded-[2rem] border-4 border-border bg-black p-1.5 shadow-[8px_8px_0_0_var(--signal)] md:max-w-60">
        <LaunchVideoPlayer
          // A new file gets a new address, so a day of caching never mixes two files.
          src={`/launch/video?v=${Math.trunc(file.modifiedMs)}`}
          poster="/launch/linktrack-launch-poster.jpg"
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
