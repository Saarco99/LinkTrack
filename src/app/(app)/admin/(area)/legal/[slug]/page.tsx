import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { requireAdmin } from "@/server/auth/admin";
import { LEGAL_PAGE_SLUGS } from "@/server/domain/legal-pages";
import { LEGAL_TEMPLATES } from "@/server/legal/templates";
import { getLegalPage } from "@/server/repositories/legal-pages";
import { saveLegalPageAction } from "../actions";
import { LegalForm } from "./legal-form";

export const instant = false;

export default async function AdminLegalEditorPage({ params }: PageProps<"/admin/legal/[slug]">) {
  await requireAdmin();
  const slug = z.enum(LEGAL_PAGE_SLUGS).safeParse((await params).slug);
  if (!slug.success) notFound();
  const [t, titles, format, page] = await Promise.all([
    getTranslations("admin.legal"),
    getTranslations("legalPages.titles"),
    getFormatter(),
    getLegalPage(slug.data),
  ]);
  return (
    <section aria-labelledby="legal-page-heading" className="flex flex-col gap-4">
      <Link
        href="/admin/legal"
        className="tap-room self-start text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        {t("back")}
      </Link>
      <h2 id="legal-page-heading" className="font-pixel text-xl">
        {titles(slug.data)}
      </h2>
      {page?.publishedAt ? (
        <p className="text-sm text-muted-foreground">
          {t("publishedOn", {
            date: format.dateTime(page.publishedAt, { dateStyle: "medium", timeStyle: "short" }),
          })}{" "}
          <Link href={`/${slug.data}`} className="underline underline-offset-4">
            {t("view")}
          </Link>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t(`unpublished.${slug.data}`)}</p>
      )}
      {page ? null : <p className="max-w-prose text-sm">{t("template")}</p>}
      <LegalForm
        action={saveLegalPageAction.bind(null, slug.data)}
        body={page?.body ?? LEGAL_TEMPLATES[slug.data]}
      />
    </section>
  );
}
