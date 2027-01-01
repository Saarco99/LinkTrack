import { PageTitle } from "@/components/page-title";
import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { TWO_FACTOR_COOKIE } from "@/server/auth/constants";
import { TwoFactorForm } from "./two-factor-form";

export default async function TwoFactorPage() {
  // No code is due: signed in already, or the ten minutes are over. Home sends
  // whoever is not signed in on to the sign-in page.
  if (!getSessionCookie(await headers(), TWO_FACTOR_COOKIE)) redirect("/dashboard");
  const t = await getTranslations("auth.twoFactor");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <PageTitle tagline="twoFactor" size="sm">
            {t("title")}
          </PageTitle>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <TwoFactorForm />
      </CardContent>
      <CardFooter className="text-sm">
        <Link href="/sign-in" className="inline-block py-3 underline underline-offset-4">
          {t("startAgain")}
        </Link>
      </CardFooter>
    </Card>
  );
}
