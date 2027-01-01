import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Disclosure } from "@/components/disclosure";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { countStorePresses, releaseButtonName } from "@/server/domain/release-day";
import type { ReleaseDayView } from "@/server/repositories/release-day";
import type { ListenersOffer } from "@/server/services/pool-out-now";
import { undoReleaseDayAction } from "./release-day/actions";

/**
 * Release day on the track page: what it is, when the track comes out or
 * since when it is, its store buttons with the presses each got, and the
 * thank-you draft. "Not out yet" undoes it.
 */
export async function ReleaseDaySection({
  trackId,
  view,
  listeners,
  justSaved,
}: {
  trackId: string;
  view: ReleaseDayView;
  /** Null for a track that was never in the pool. */
  listeners: ListenersOffer | null;
  justSaved: "out" | "scheduled" | null;
}) {
  const [t, format] = await Promise.all([getTranslations("tracks.releaseDay"), getFormatter()]);
  const isSet = view.releaseDaySetAt !== null;
  const isOut = view.releasedAt !== null;
  const day = view.releaseDate
    ? format.dateTime(new Date(`${view.releaseDate}T12:00:00Z`), {
        dateStyle: "long",
        timeZone: "UTC",
      })
    : "";
  const presses = countStorePresses(view.links, view.clicks, t("form.listen"));

  return (
    <section aria-labelledby="release-day-heading">
      <Disclosure
        heading={
          <h2 id="release-day-heading" className="font-pixel text-xl">
            {t("title")}
          </h2>
        }
        note={isSet ? t(isOut ? "note.out" : "note.set", { date: day }) : t("note.none")}
        defaultOpen={justSaved !== null}
      >
        <div className="flex flex-col gap-4">
          {justSaved ? (
            <Alert role="status">
              <AlertDescription>{t(`saved.${justSaved}`)}</AlertDescription>
            </Alert>
          ) : null}
          {!isSet ? (
            <p className="text-sm text-muted-foreground">{t("intro")}</p>
          ) : isOut ? (
            <p>{t("outSince", { date: day })}</p>
          ) : (
            <p>{t("comesOut", { date: day })}</p>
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
                        <span className="min-w-0 flex-1 truncate text-xs">
                          {t("removedButton")}
                        </span>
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

          {isSet && listeners ? <ListenersLine listeners={listeners} isOut={isOut} /> : null}

          <div className="flex flex-wrap gap-2">
            <Link
              href={`/tracks/${trackId}/release-day`}
              className={buttonVariants({ variant: "secondary" })}
            >
              {isSet ? t("change") : t("start")}
            </Link>
            {isSet ? (
              <ActionForm action={undoReleaseDayAction.bind(null, trackId)}>
                <Button type="submit" variant="ghost">
                  {t("undo")}
                </Button>
              </ActionForm>
            ) : null}
          </div>
          {isSet ? <p className="text-xs text-muted-foreground">{t("undoHint")}</p> : null}
        </div>
      </Disclosure>
    </section>
  );
}

/** What people in the track pool hear of it, as the artist decided on the form. */
async function ListenersLine({
  listeners: { told, agreed, listeners: count },
  isOut,
}: {
  listeners: ListenersOffer;
  isOut: boolean;
}) {
  const t = await getTranslations("tracks.releaseDay.listeners");
  if (told) return <p className="text-sm">{t("told", { count: told })}</p>;
  // Out, and nobody was there to be told.
  if (count === 0 && (isOut || !agreed)) return null;
  // The notices went out to nobody, and these came after it.
  const hears = agreed && told === null;
  return <p className="text-sm">{t(hears ? "yes" : "no", { count })}</p>;
}
