import { getTranslations } from "next-intl/server";
import { AddSampleDataButton } from "./sample-data-buttons";

/** On Home, for a new workspace: see LinkTrack working before adding real people. */
export async function SampleDataCard() {
  const t = await getTranslations("sampleData.card");
  return (
    <section
      aria-labelledby="sample-data-heading"
      className="flex flex-col gap-3 pixel-box border bg-card p-5"
    >
      <h2 id="sample-data-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("description")}</p>
      <AddSampleDataButton />
    </section>
  );
}
