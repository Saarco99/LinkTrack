import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { FreshMenu } from "@/components/fresh-menu";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";

/**
 * An app page that does not exist, shown inside the app with its menu.
 *
 * The answer's status stays 200: with Cache Components, Next.js sends the
 * static shell before a page can check the session and look anything up, and
 * the status goes out with it (node_modules/next/dist/docs, loading.md,
 * "Status codes"). Next.js marks the page noindex instead.
 */
export default async function AppNotFound() {
  const t = await getTranslations("notFound");
  return (
    <>
      <FreshMenu />
      <PageTitle tagline="notFound">{t("title")}</PageTitle>
      <p className="max-w-prose text-muted-foreground">{t("body")}</p>
      <Link href="/dashboard" className={buttonVariants({ className: "self-start" })}>
        {t("dashboard")}
      </Link>
    </>
  );
}
