import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { LegalPage } from "@/components/legal/legal-page";
import { publicMetadata } from "@/lib/public-metadata";
import { getPublishedLegalPage } from "@/server/repositories/legal-pages";

// Nothing to show before the database answers. Next.js has sent its empty
// shell by then, so an unpublished page is the not-found page (marked
// noindex) with a 200 status, like /admin.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("legalPages.titles");
  return publicMetadata({ path: "/refunds", title: t("refunds") });
}

/** Written and published in the admin area; not found until then. */
export default async function RefundsPage() {
  await connection();
  const page = await getPublishedLegalPage("refunds");
  if (!page) notFound();
  return <LegalPage slug="refunds" page={page} />;
}
