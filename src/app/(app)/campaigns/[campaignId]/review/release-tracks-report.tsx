import { getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { ListeningHeatMap } from "@/components/tracking/listening-heat-map";
import {
  reportTrackName,
  type ReleaseTrackListener,
  type ReleaseTrackSummary,
} from "@/server/domain/release-report";
import type { ListeningHeatMap as HeatMapData } from "@/server/services/heat-map";

/** A release's results track by track, with who listened to each one and where. */
export async function ReleaseTracksReport({
  tracks,
  heatMaps,
}: {
  tracks: readonly ReleaseTrackSummary[];
  heatMaps: ReadonlyMap<string, HeatMapData>;
}) {
  const [t, heatT] = await Promise.all([
    getTranslations("campaigns.review.report.release"),
    getTranslations("heatMap"),
  ]);
  const listenerLine = (listener: ReleaseTrackListener) =>
    [
      listener.plays === 0
        ? t("listener.notPlayed")
        : listener.completed
          ? t("listener.completed", { plays: listener.plays })
          : listener.maxDepthPercent === 0
            ? t("listener.heardUnderQuarter", { plays: listener.plays })
            : t("listener.heard", { plays: listener.plays, percent: listener.maxDepthPercent }),
      listener.willPlay === null ? null : t(`listener.willPlay.${listener.willPlay}`),
      listener.favorite ? t("listener.favorite") : null,
      listener.downloads === 0 ? null : t("listener.downloads", { count: listener.downloads }),
    ]
      .filter((part) => part !== null)
      .join(" · ");

  return (
    <section aria-labelledby="release-tracks-heading" className="flex flex-col gap-3">
      <div>
        <h3 id="release-tracks-heading" className="font-pixel text-lg">
          {t("title")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <ol className="flex flex-col gap-3">
        {tracks.map((summary, index) => {
          const name = reportTrackName(summary.track);
          const heatMap = heatMaps.get(summary.track.id);
          return (
            <li key={summary.track.id} className="pixel-box flex flex-col gap-3 border p-3">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <span>
                  {summary.track.removed ? null : (
                    <span className="text-muted-foreground">{index + 1}. </span>
                  )}
                  {name}
                </span>
                {summary.track.removed ? <Badge variant="outline">{t("removed")}</Badge> : null}
              </p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-5">
                {(["played", "completed", "downloaded", "willPlay", "favorites"] as const).map(
                  (key) => (
                    <div key={key}>
                      <dt className="text-muted-foreground">{t(`counts.${key}`)}</dt>
                      <dd className="font-pixel text-lg">{summary[key]}</dd>
                    </div>
                  ),
                )}
              </dl>
              {summary.listeners.length > 0 ? (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">
                    {t("who", { track: name })}
                  </summary>
                  <div className="flex flex-col gap-4 pt-3">
                    <ul className="flex flex-col divide-y divide-border">
                      {summary.listeners.map((listener, position) => (
                        <li key={position} className="flex flex-wrap justify-between gap-x-4 py-2">
                          <span>{listener.name || t("listener.unknown")}</span>
                          <span className="text-muted-foreground">{listenerLine(listener)}</span>
                        </li>
                      ))}
                    </ul>
                    {heatMap ? (
                      <ListeningHeatMap
                        map={heatMap.map}
                        peaks={heatMap.peaks}
                        trackTitle={name}
                        description={heatT("campaignDescription")}
                      />
                    ) : null}
                  </div>
                </details>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
