import { getTranslations } from "next-intl/server";
import { hiddenCount } from "@/server/services/pool-feed";
import { showAllAgainAction } from "../actions";
import { OwnList, TakeBack } from "../own-list";

/** The way back from "Not for me", also long after the button that undoes it is gone. */
export async function HiddenTracks({ userId }: { userId: string }) {
  const [t, count] = await Promise.all([
    getTranslations("pool.settings.hidden"),
    hiddenCount(userId),
  ]);
  return (
    <OwnList id="hidden" title={t("title")}>
      <p className="text-sm text-muted-foreground">
        {count === 0 ? t("none") : t("text", { count })}
      </p>
      {count === 0 ? null : (
        <TakeBack action={showAllAgainAction} done={t("done")}>
          {t("button")}
        </TakeBack>
      )}
    </OwnList>
  );
}
