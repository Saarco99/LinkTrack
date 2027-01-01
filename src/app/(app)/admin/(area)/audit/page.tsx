import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/server/auth/admin";
import { LEGAL_PAGE_SLUGS } from "@/server/domain/legal-pages";
import { planChangeSchema } from "@/server/domain/plan-settings";
import { PLAN_IDS } from "@/server/domain/plans";
import { TESTED_FEATURES } from "@/server/domain/testing";
import { listAuditEvents, type AdminAuditRow } from "@/server/repositories/admin-users";
import { planNames } from "@/server/services/plan-names";
import { PlanChanges } from "../plans/plan-changes";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const legalSlugSchema = z.enum(LEGAL_PAGE_SLUGS);
const planSchema = z.enum(PLAN_IDS);
const changesSchema = z.array(planChangeSchema);

export const instant = false;

export default async function AdminAuditPage({ searchParams }: PageProps<"/admin/audit">) {
  await requireAdmin();
  const params = await searchParams;
  const target = z.uuid().safeParse(first(params.target));
  const pageNumber = Number(first(params.page));
  const page = Number.isInteger(pageNumber) && pageNumber > 0 ? Math.min(pageNumber, 10_000) : 1;
  const [t, tFeatures, legalTitles, names, format, result] = await Promise.all([
    getTranslations("admin.audit"),
    getTranslations("admin.testers.features"),
    getTranslations("legalPages.titles"),
    planNames(),
    getFormatter(),
    listAuditEvents({ targetId: target.success ? target.data : undefined, page }),
  ]);
  const pageHref = (next: number) => {
    const query = new URLSearchParams();
    if (target.success) query.set("target", target.data);
    if (next > 1) query.set("page", String(next));
    const search = query.toString();
    return search ? `/admin/audit?${search}` : "/admin/audit";
  };

  const triedIn = (features: string): string =>
    TESTED_FEATURES.filter((feature) => features.split(", ").includes(feature))
      .map((feature) => tFeatures(feature))
      .join(", ") || t("triesNothing");

  /** What the action was about: a legal page, a plan and the account it went to, or a track. */
  const subjectOf = (row: AdminAuditRow): string => {
    const slug = legalSlugSchema.safeParse(row.targetType === "legal_page" ? row.targetId : null);
    const plan = planSchema.safeParse(row.plan);
    return [
      slug.success ? legalTitles(slug.data) : null,
      plan.success ? names[plan.data] : null,
      row.targetEmail,
      row.trackTitle,
      row.pageAddress && `@${row.pageAddress}`,
      row.features === null ? null : triedIn(row.features),
    ]
      .filter((part) => part !== null)
      .map((part) => ` · ${part}`)
      .join("");
  };

  return (
    <section aria-labelledby="audit-heading" className="flex flex-col gap-4">
      <h2 id="audit-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("explain")}</p>
      {result.rows.length === 0 ? (
        <p className="text-muted-foreground">{t("none")}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {result.rows.map((row) => {
            const changes = changesSchema.safeParse(row.changes);
            return (
              <li key={row.id} className="flex min-w-0 flex-col gap-1 pixel-box border bg-card p-3">
                <p className="text-sm break-words">
                  <span className="font-medium">{t(`actions.${row.action}`)}</span>
                  {subjectOf(row)}
                </p>
                <p className="text-xs break-words text-muted-foreground">
                  {t("by", {
                    who: row.actorEmail ?? t("serverCommand"),
                    when: format.dateTime(row.createdAt, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
                </p>
                {row.note && row.note !== "cli" ? (
                  <p className="text-sm break-words">{row.note}</p>
                ) : null}
                {changes.success ? <PlanChanges changes={changes.data} names={names} /> : null}
              </li>
            );
          })}
        </ol>
      )}
      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={pageHref(page - 1)} className={buttonVariants({ variant: "outline" })}>
            {t("newer")}
          </Link>
        ) : null}
        {result.hasMore ? (
          <Link href={pageHref(page + 1)} className={buttonVariants({ variant: "outline" })}>
            {t("older")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
