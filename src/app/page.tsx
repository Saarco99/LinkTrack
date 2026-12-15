import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LogoMark } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button";

export default async function HomePage() {
  const t = await getTranslations("home");
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 p-8">
      <LogoMark className="size-14" />
      <PageTitle tagline="landing" size="lg">
        {t("title")}
      </PageTitle>
      <p className="text-muted-foreground">{t("tagline")}</p>
      <div className="flex gap-3">
        <Link href="/sign-in" className={buttonVariants({ size: "lg" })}>
          {t("signIn")}
        </Link>
        <Link href="/sign-up" className={buttonVariants({ variant: "secondary", size: "lg" })}>
          {t("signUp")}
        </Link>
      </div>
    </main>
  );
}
