import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("notFound");
  return { title: t("title") };
}

/**
 * Any address that does not exist. Next.js sends this file with every page,
 * listening pages too, so it stays small: plain markup, no session lookup and
 * no client components of its own. The dashboard link leads signed-out
 * visitors to the sign-in page.
 */
export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-6 px-5 py-16">
      {/* The name keeps the pixel font in every theme, as in the logo. */}
      <p aria-hidden className="font-(family-name:--font-geist-pixel-square) text-xl">
        Link<span className="text-primary">Track</span>
      </p>
      <PageTitle tagline="notFound">{t("title")}</PageTitle>
      <p className="text-muted-foreground">{t("body")}</p>
      <div className="flex flex-wrap gap-3">
        <Link href="/" className={buttonVariants()}>
          {t("home")}
        </Link>
        <Link href="/dashboard" className={buttonVariants({ variant: "secondary" })}>
          {t("dashboard")}
        </Link>
      </div>
    </main>
  );
}
