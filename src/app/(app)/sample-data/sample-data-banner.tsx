import { getTranslations } from "next-intl/server";
import { requireMember } from "@/server/auth/session";
import { getSampleDataStatus } from "@/server/repositories/sample-data";
import { RemoveSampleDataButton } from "./sample-data-buttons";

/** At the top of every app page while sample data is in the workspace. */
export async function SampleDataBanner() {
  const { membership } = await requireMember();
  const status = await getSampleDataStatus(membership.workspaceId);
  if (!status.present) return null;
  const t = await getTranslations("sampleData.banner");
  return (
    <section
      aria-labelledby="sample-data-banner-heading"
      className="flex flex-wrap items-center justify-between gap-3 pixel-box border border-signal bg-card p-4"
    >
      <div className="flex min-w-0 max-w-2xl flex-col gap-1">
        <h2 id="sample-data-banner-heading" className="font-pixel text-lg text-signal">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <RemoveSampleDataButton />
    </section>
  );
}
