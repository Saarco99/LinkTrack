import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { countStorePresses, releaseButtonName } from "@/server/domain/release-day";
import type { ReleaseDayView } from "@/server/repositories/release-day";
import { undoReleaseDayAction } from "./release-day/actions";

/**
 * Release day on the track page: what it is, when the track comes out or
 * since when it is, its store buttons with the presses each got, and the
 * thank-you draft. "Not out yet" undoes it.
 */
export async function ReleaseDaySection({
  trackId,
  view,
  justSaved,
}: {
  trackId: string;
  view: ReleaseDayView;
  justSaved: "out" | "scheduled" | null;
}) {
  const [t, format] = await Promise.all([getTranslations("tracks.releaseDay"), getFormatter()]);
  const date = (value: string) =>
    format.dateTime(new Date(`${value}T12:00:00Z`), { dateStyle: "long", timeZone: "UTC" });
  const isSet = view.releaseDaySetAt !== null;
  const isOut = view.releasedAt !== null;
  const presses = countStorePresses(view.links, view.clicks, t("form.listen"));

  return (
    <section aria-labelledby="release-day-heading" className="flex flex-col gap-3">
      <h2 id="release-day-heading" className="font-pixel text-xl">
        {t("title")}
      </h2>
      {justSaved ? (
        <Alert role="status">
          <AlertDescription>{t(`saved.${justSaved}`)}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-col gap-4 pixel-box border bg-card p-4">
        {!isSet ? (
          <p className="text-sm text-muted-foreground">{t("intro")}</p>
        ) : isOut ? (
          <p>{t("outSince", { date: date(view.releaseDate ?? "") })}</p>
        ) : (
          <p>{t("comesOut", { date: date(view.releaseDate ?? "") })}</p>
        )}

        {isSet ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">{t("buttonsHeading")}</h3>
            <ul className="flex flex-col divide-y divide-border">
              {view.links.map((link, index) => {
                const name = releaseButtonName(link) ?? t("form.listen");
                return (
                  <li key={link.position} className="flex flex-wrap items-baseline gap-x-3 py-2">
                    <span className="font-medium">{name}</span>
                    <span
                      className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                      dir="ltr"
                    >
                      {link.url}
                    </span>
                    {isOut ? (
                      <span className="text-sm text-muted-foreground">
                        {t("presses", { count: presses.links[index] ?? 0 })}
                      </span>
                    ) : null}
                  </li>
                );
              })}
              {isOut
                ? presses.earlier.map((earlier, index) => (
                    // Two removed buttons may have had the same name.
                    <li
                      key={`earlier-${index}`}
                      className="flex flex-wrap items-baseline gap-x-3 py-2 text-muted-foreground"
                    >
                      <span className="font-medium">{earlier.store}</span>
                      <span className="min-w-0 flex-1 truncate text-xs">{t("removedButton")}</span>
                      <span className="text-sm">{t("presses", { count: earlier.count })}</span>
                    </li>
                  ))
                : null}
            </ul>
            {isOut ? <p className="text-xs text-muted-foreground">{t("pressesNote")}</p> : null}
          </div>
        ) : null}

        {isOut ? (
          view.thanksCampaign ? (
            <p className="text-sm">
              {t(`thanks.${view.thanksCampaign.status === "draft" ? "draft" : "started"}`)}{" "}
              <Link href={`/campaigns/${view.thanksCampaign.id}`} className="underline">
                {t("thanks.open")}
              </Link>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{t("thanks.nobody")}</p>
          )
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Link
            href={`/tracks/${trackId}/release-day`}
            className={buttonVariants({ variant: isSet ? "outline" : "default" })}
          >
            {isSet ? t("change") : t("start")}
          </Link>
          {isSet ? (
            <form action={undoReleaseDayAction.bind(null, trackId)}>
              <Button type="submit" variant="ghost">
                {t("undo")}
              </Button>
            </form>
          ) : null}
        </div>
        {isSet ? <p className="text-xs text-muted-foreground">{t("undoHint")}</p> : null}
      </div>
    </section>
  );
}
