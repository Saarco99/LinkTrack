import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { byteSizeLabel } from "@/lib/byte-size";
import { requireAdmin } from "@/server/auth/admin";
import { systemHealth, type HealthLine } from "@/server/services/system-health";

const BADGE = { ok: "success", warn: "secondary", bad: "destructive" } as const;

export const instant = false;

export default async function AdminHealthPage() {
  await requireAdmin();
  const [t, format, lines] = await Promise.all([
    getTranslations("admin.health"),
    getFormatter(),
    systemHealth(new Date()),
  ]);
  const when = (iso: unknown) =>
    typeof iso === "string" ? format.relativeTime(new Date(iso), new Date()) : t("never");

  function detail(line: HealthLine): string {
    const v = line.value;
    switch (line.key) {
      case "database":
        return t("databaseDetail", {
          size: byteSizeLabel(Number(v.sizeBytes ?? 0)),
          ms: Number(v.latencyMs ?? 0),
        });
      case "migrations":
        return t("migrationsDetail", { count: Number(v.applied ?? 0) });
      case "worker":
        return t("workerDetail", { when: when(v.lastHeartbeatAt) });
      case "jobs_failed":
        return t("jobsFailedDetail", { count: Number(v.count ?? 0) });
      case "disk":
        return v.totalBytes === undefined
          ? t("diskUnknown")
          : t("diskDetail", {
              free: byteSizeLabel(Number(v.freeBytes)),
              total: byteSizeLabel(Number(v.totalBytes)),
            });
      case "audio_served": {
        const top = [1, 2, 3, 4, 5]
          .filter((rank) => v[`top${rank}Name`] !== undefined)
          .map(
            (rank) =>
              `${String(v[`top${rank}Name`])} (${byteSizeLabel(Number(v[`top${rank}Bytes`]))})`,
          );
        return t("audioDetail", {
          total: byteSizeLabel(Number(v.totalBytes ?? 0)),
          top: top.length > 0 ? top.join(", ") : t("nobody"),
        });
      }
      case "mail_accounts":
        return t("mailDetail", { count: Number(v.failing ?? 0) });
      case "backup":
        return t("backupDetail", { when: when(v.newestAt) });
      case "version":
        return t("versionDetail", { version: String(v.version ?? "unknown") });
    }
  }

  return (
    <section aria-labelledby="health-heading" className="flex flex-col gap-4">
      <h2 id="health-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {lines
          .filter((line) => line.status !== "hidden")
          .map((line) => (
            <li key={line.key} className="flex min-w-0 flex-col gap-2 pixel-box border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-pixel text-base">{t(`lines.${line.key}`)}</h3>
                {line.status === "hidden" ? null : (
                  <Badge variant={BADGE[line.status]}>{t(`status.${line.status}`)}</Badge>
                )}
              </div>
              <p className="text-sm break-words text-muted-foreground">{detail(line)}</p>
            </li>
          ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t("countsOnly")}</p>
    </section>
  );
}
