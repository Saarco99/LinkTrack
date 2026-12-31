import { getTranslations } from "next-intl/server";
import { setFeedLearnsAction } from "../actions";
import { OwnList, TakeBack } from "../own-list";

/** Whether "For you" learns from what this listener does. */
export async function FeedLearning({ isOn }: { isOn: boolean }) {
  const t = await getTranslations("pool.settings.learning");
  return (
    <OwnList id="learning" title={t("title")}>
      <p className="text-sm text-muted-foreground">{t(isOn ? "on" : "off")}</p>
      <TakeBack action={setFeedLearnsAction.bind(null, !isOn)} done={t(isOn ? "nowOff" : "nowOn")}>
        {t(isOn ? "turnOff" : "turnOn")}
      </TakeBack>
    </OwnList>
  );
}
