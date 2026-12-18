import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/server/auth/admin";

export const instant = false;

export default async function AdminTwoFactorPage() {
  await requireAdmin({ allowWithoutTwoFactor: true });
  const t = await getTranslations("admin.twoFactor");
  return (
    <>
      <PageTitle tagline="admin">{t("title")}</PageTitle>
      <p className="max-w-prose">{t("explain")}</p>
      <Link href="/settings/security" className={buttonVariants({ className: "self-start" })}>
        {t("action")}
      </Link>
    </>
  );
}
