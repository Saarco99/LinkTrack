import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/brand/logo";

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const t = await getTranslations("privacyPolicy");
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 p-6">
      <Link href="/" className="self-center">
        <Logo />
      </Link>
      {children}
      <Link
        href="/privacy"
        className="self-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        {t("title")}
      </Link>
    </main>
  );
}
