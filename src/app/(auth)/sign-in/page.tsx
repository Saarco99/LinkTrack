import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Suspense } from "react";
import { GoogleSignInSection } from "../google-sign-in-section";
import { ForgotPasswordLink } from "./forgot-password-link";
import { SignInForm } from "./sign-in-form";

export default async function SignInPage() {
  const t = await getTranslations("auth.signIn");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <PageTitle tagline="signIn" size="sm">
            {t("title")}
          </PageTitle>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Suspense fallback={null}>
          <GoogleSignInSection />
        </Suspense>
        <SignInForm />
        <Suspense fallback={null}>
          <ForgotPasswordLink />
        </Suspense>
      </CardContent>
      <CardFooter className="gap-1 text-sm text-muted-foreground">
        {t("noAccount")}
        <Link href="/sign-up" className="py-3 text-foreground underline underline-offset-4">
          {t("signUpLink")}
        </Link>
      </CardFooter>
    </Card>
  );
}
