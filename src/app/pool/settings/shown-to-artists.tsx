import { getTranslations } from "next-intl/server";
import { PendingButton } from "@/components/pending-button";
import { shownToArtists } from "@/server/services/pool-results";
import { takeBackAction } from "../actions";

/** What artists got from this listener. Taking it back works here also when a track left the pool. */
export async function ShownToArtists({ userId }: { userId: string }) {
  const [t, shown] = await Promise.all([getTranslations("pool.shown"), shownToArtists(userId)]);
  return (
    <section aria-labelledby="shown" className="flex max-w-xl flex-col gap-4">
      <h2 id="shown" className="font-pixel text-2xl">
        {t("title")}
      </h2>
      <p role="status" className="text-sm text-muted-foreground">
        {t(shown.length === 0 ? "none" : "text")}
      </p>
      {shown.length === 0 ? null : (
        <ul className="flex flex-col gap-5">
          {shown.map(({ entryId, track, contact, comment }) => (
            <li key={entryId} className="flex min-w-0 flex-col items-start gap-3 border-s-2 ps-3">
              <h3 dir="auto" className="font-medium wrap-anywhere">
                {track}
              </h3>
              {contact ? (
                <form action={takeBackAction.bind(null, entryId, "contact")}>
                  <p className="mb-2 text-sm">{t("contact")}</p>
                  <PendingButton variant="outline" aria-label={t("stopLabel", { track })}>
                    {t("stop")}
                  </PendingButton>
                </form>
              ) : null}
              {comment === null ? null : (
                <form action={takeBackAction.bind(null, entryId, "comment")}>
                  <p dir="auto" className="mb-2 text-sm wrap-anywhere whitespace-pre-line">
                    {comment}
                  </p>
                  <PendingButton variant="outline" aria-label={t("deleteLabel", { track })}>
                    {t("delete")}
                  </PendingButton>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
