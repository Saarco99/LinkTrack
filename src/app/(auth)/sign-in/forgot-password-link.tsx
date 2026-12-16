import Link from "next/link";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { systemMailEnabled } from "@/server/services/system-mail";

/**
 * Only when the instance can send email. Read at request time, so the page
 * around it stays static and the build needs no runtime settings.
 */
export async function ForgotPasswordLink() {
  await connection();
  if (!systemMailEnabled()) return null;
  const t = await getTranslations("auth.signIn");
  return (
    <Link
      href="/forgot-password"
      className="self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
    >
      {t("forgotPassword")}
    </Link>
  );
}
