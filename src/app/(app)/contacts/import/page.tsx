import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { contactCsvLimits } from "@/server/domain/contacts/csv-import";
import { ImportForm } from "./import-form";

export default async function ImportContactsPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/contacts"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("contacts.backToList")}
        </Link>
        <PageTitle tagline="contactImport">{t("contacts.import.title")}</PageTitle>
        <p className="text-muted-foreground">{t("contacts.import.description")}</p>
      </div>
      <section aria-labelledby="columns-heading" className="flex flex-col gap-1 text-sm">
        <h2 id="columns-heading" className="font-medium">
          {t("contacts.import.columnsHeading")}
        </h2>
        <p className="text-muted-foreground">{t("contacts.import.columnsList")}</p>
        <p className="text-muted-foreground">
          {t("contacts.import.rules", { maxRows: contactCsvLimits.maxRows })}
        </p>
      </section>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <ImportSection />
      </Suspense>
    </>
  );
}

async function ImportSection() {
  await requireMember();
  return <ImportForm maxBytes={contactCsvLimits.maxBytes} maxRows={contactCsvLimits.maxRows} />;
}
