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
import { SignUpForm } from "./sign-up-form";

export default async function SignUpPage() {
  const t = await getTranslations("auth.signUp");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <PageTitle tagline="signUp" size="sm">
            {t("title")}
          </PageTitle>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <SignUpForm />
      </CardContent>
      <CardFooter className="gap-1 text-sm text-muted-foreground">
        {t("haveAccount")}
        <Link href="/sign-in" className="text-foreground underline underline-offset-4">
          {t("signInLink")}
        </Link>
      </CardFooter>
    </Card>
  );
}
