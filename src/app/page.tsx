import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";

export default async function HomePage() {
  const t = await getTranslations("home");
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 p-8">
      <h1 className="text-3xl font-semibold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("tagline")}</p>
      <div className="flex gap-3">
        <Link href="/sign-in" className={buttonVariants()}>
          {t("signIn")}
        </Link>
        <Link href="/sign-up" className={buttonVariants({ variant: "outline" })}>
          {t("signUp")}
        </Link>
      </div>
    </main>
  );
}
