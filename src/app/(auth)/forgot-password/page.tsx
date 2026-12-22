import Link from "next/link";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { systemMailEnabled } from "@/server/services/system-mail";
import { ForgotPasswordForm } from "./forgot-password-form";

export default async function ForgotPasswordPage() {
  const t = await getTranslations("auth.forgotPassword");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <PageTitle tagline="forgotPassword" size="sm">
            {t("title")}
          </PageTitle>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense fallback={null}>
          <ResetByEmail />
        </Suspense>
      </CardContent>
      <CardFooter className="text-sm">
        <Link href="/sign-in" className="py-3 text-foreground underline underline-offset-4">
          {t("backToSignIn")}
        </Link>
      </CardFooter>
    </Card>
  );
}

async function ResetByEmail() {
  await connection();
  if (systemMailEnabled()) return <ForgotPasswordForm />;
  const t = await getTranslations("auth.forgotPassword");
  return <p className="text-sm text-muted-foreground">{t("unavailable")}</p>;
}
