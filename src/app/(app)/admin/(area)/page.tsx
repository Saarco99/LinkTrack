import { getFormatter, getTranslations } from "next-intl/server";
import { byteSizeLabel } from "@/lib/byte-size";
import { requireAdmin } from "@/server/auth/admin";
import { adminOverview } from "@/server/repositories/admin-stats";
import { Stat } from "./stat";

export const instant = false;

export default async function AdminOverviewPage() {
  await requireAdmin();
  const [t, format, overview] = await Promise.all([
    getTranslations("admin.overview"),
    getFormatter(),
    adminOverview(new Date()),
  ]);
  const n = (value: number) => format.number(value);
  return (
    <section aria-labelledby="overview-heading" className="flex flex-col gap-4">
      <h2 id="overview-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label={t("signUps7d")} value={n(overview.signUps7d)} />
        <Stat label={t("signUps30d")} value={n(overview.signUps30d)} />
        <Stat
          label={t("activeWorkspaces30d")}
          value={n(overview.activeWorkspaces30d)}
          hint={t("activeHint")}
        />
        <Stat label={t("emailsSentToday")} value={n(overview.emailsSentToday)} />
        <Stat label={t("emailsSent7d")} value={n(overview.emailsSent7d)} />
        <Stat label={t("bounced7d")} value={n(overview.bounced7d)} />
        <Stat label={t("complaints7d")} value={n(overview.complaints7d)} />
        <Stat label={t("optOuts7d")} value={n(overview.optOuts7d)} />
        <Stat label={t("uploads")} value={byteSizeLabel(overview.uploadsBytes)} />
      </div>
    </section>
  );
}
