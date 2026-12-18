import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/server/auth/admin";
import { LEGAL_PAGE_SLUGS } from "@/server/domain/legal-pages";
import { listLegalPages } from "@/server/repositories/legal-pages";

export const instant = false;

export default async function AdminLegalPage() {
  await requireAdmin();
  const [t, titles, format, saved] = await Promise.all([
    getTranslations("admin.legal"),
    getTranslations("legalPages.titles"),
    getFormatter(),
    listLegalPages(),
  ]);
  return (
    <section aria-labelledby="legal-heading" className="flex flex-col gap-4">
      <h2 id="legal-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t("explain")}</p>
      <ul className="flex flex-col gap-2">
        {LEGAL_PAGE_SLUGS.map((slug) => {
          const page = saved.find((row) => row.slug === slug);
          const publishedAt = page?.publishedAt ?? null;
          const hasNewDraft = page !== undefined && page.body !== page.publishedBody;
          return (
            <li
              key={slug}
              className="flex min-w-0 flex-col gap-3 pixel-box border bg-card p-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-medium">{titles(slug)}</h3>
                  {publishedAt ? (
                    <Badge variant="success">{t("published")}</Badge>
                  ) : (
                    <Badge variant="secondary">{t("notPublished")}</Badge>
                  )}
                  {hasNewDraft ? <Badge variant="outline">{t("draft")}</Badge> : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {publishedAt
                    ? t("publishedOn", {
                        date: format.dateTime(publishedAt, { dateStyle: "medium" }),
                      })
                    : t(`unpublished.${slug}`)}
                </p>
              </div>
              <Link
                href={`/admin/legal/${slug}`}
                className={buttonVariants({ variant: "outline", className: "self-start" })}
                aria-label={t("editLabel", { page: titles(slug) })}
              >
                {t("edit")}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
