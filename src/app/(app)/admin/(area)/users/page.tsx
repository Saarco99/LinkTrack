import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { byteSizeLabel } from "@/lib/byte-size";
import { requireAdmin } from "@/server/auth/admin";
import { listUsersWithPlans } from "@/server/services/admin-users";
import { planNames } from "@/server/services/plan-names";
import { isPersonalCopy } from "@/server/services/licence";
import { plansEnabled } from "@/server/services/plans";
import { PlanBadges } from "../plan-badges";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function pageOf(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 10_000) : 1;
}

function href(query: string | undefined, page: number): string {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/admin/users?${search}` : "/admin/users";
}

export const instant = false;

export default async function AdminUsersPage({ searchParams }: PageProps<"/admin/users">) {
  await requireAdmin();
  const params = await searchParams;
  const query = first(params.q)?.trim().slice(0, 200) || undefined;
  const page = pageOf(first(params.page));
  const [t, format, names, result] = await Promise.all([
    getTranslations("admin.users"),
    getFormatter(),
    planNames(),
    listUsersWithPlans({ query, page }),
  ]);

  const storageLabel = ({ storageBytes, workspacePlan }: (typeof result.rows)[number]) => {
    const limit = workspacePlan?.storageLimitBytes ?? null;
    const used = byteSizeLabel(storageBytes);
    return limit === null ? used : t("usedOf", { used, limit: byteSizeLabel(limit) });
  };

  return (
    <section aria-labelledby="users-heading" className="flex flex-col gap-4">
      <h2 id="users-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <form role="search" action="/admin/users" className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:max-w-sm">
          <Label htmlFor="q">{t("search")}</Label>
          <Input id="q" name="q" type="search" defaultValue={query ?? ""} />
        </div>
        <Button type="submit">{t("searchButton")}</Button>
      </form>

      {plansEnabled() || isPersonalCopy() ? null : (
        <p className="max-w-prose text-sm text-muted-foreground">{t("plansOff")}</p>
      )}

      {result.rows.length === 0 ? (
        <p className="text-muted-foreground">{t("none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {result.rows.map((row) => (
            <li
              key={row.id}
              className="flex min-w-0 flex-col gap-2 pixel-box border bg-card p-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Link
                  href={`/admin/users/${row.id}`}
                  className="truncate font-medium underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {row.email}
                </Link>
                <p className="text-sm wrap-anywhere text-muted-foreground">
                  {t("rowLine", {
                    name: row.name,
                    joined: format.dateTime(row.createdAt, { dateStyle: "medium" }),
                    storage: storageLabel(row),
                  })}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {row.workspacePlan ? (
                  <PlanBadges workspacePlan={row.workspacePlan} names={names} />
                ) : null}
                {row.suspendedAt ? <Badge variant="destructive">{t("suspended")}</Badge> : null}
                {row.twoFactorEnabled ? <Badge variant="success">{t("twoFactor")}</Badge> : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={href(query, page - 1)} className={buttonVariants({ variant: "outline" })}>
            {t("previous")}
          </Link>
        ) : null}
        {result.hasMore ? (
          <Link href={href(query, page + 1)} className={buttonVariants({ variant: "outline" })}>
            {t("next")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
