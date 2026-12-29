import { getTranslations } from "next-intl/server";
import { shownToArtists } from "@/server/services/pool-results";
import { takeBackAction } from "../actions";
import { OwnList, TakeBack } from "../own-list";

/** What artists got from this listener. Taking it back works here also when a track left the pool. */
export async function ShownToArtists({ userId }: { userId: string }) {
  const [t, shown] = await Promise.all([getTranslations("pool.shown"), shownToArtists(userId)]);
  return (
    <OwnList id="shown" title={t("title")}>
      <p className="text-sm text-muted-foreground">{t(shown.length === 0 ? "none" : "text")}</p>
      {shown.length === 0 ? null : (
        <ul className="flex flex-col gap-5">
          {shown.map(({ entryId, track: title, contact, comment }) => {
            const track = title ?? t("withheld");
            return (
              <li key={entryId} className="flex min-w-0 flex-col items-start gap-3 border-s-2 ps-3">
                <h3 dir="auto" className="font-medium wrap-anywhere">
                  {track}
                </h3>
                {contact ? (
                  <div className="flex flex-col items-start gap-2">
                    <p className="text-sm">{t("contact")}</p>
                    <TakeBack
                      action={takeBackAction.bind(null, entryId, "contact")}
                      label={t("stopLabel", { track })}
                      done={t("stopped", { track })}
                    >
                      {t("stop")}
                    </TakeBack>
                  </div>
                ) : null}
                {comment === null ? null : (
                  <div className="flex flex-col items-start gap-2">
                    <p dir="auto" className="text-sm wrap-anywhere whitespace-pre-line">
                      {comment}
                    </p>
                    <TakeBack
                      action={takeBackAction.bind(null, entryId, "comment")}
                      label={t("deleteLabel", { track })}
                      done={t("deleted", { track })}
                    >
                      {t("delete")}
                    </TakeBack>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </OwnList>
  );
}
