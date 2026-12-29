import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PoolLine } from "@/components/public/pool-invite";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CheckInboxInstead } from "../check-inbox";
import { GoogleSignInSection } from "../google-sign-in-section";
import { ForgotPasswordLink } from "./forgot-password-link";
import { SignInForm } from "./sign-in-form";

// Sent in one piece, so nothing moves while it loads: see ../layout.tsx.
export const instant = false;

export default async function SignInPage() {
  const [t, tInbox] = await Promise.all([
    getTranslations("auth.signIn"),
    getTranslations("auth.checkInbox"),
  ]);
  return (
    <CheckInboxInstead
      title={
        <PageTitle tagline="checkInbox" size="sm" focusable>
          {tInbox("title")}
        </PageTitle>
      }
    >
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
          <GoogleSignInSection />
          <SignInForm />
          <ForgotPasswordLink />
        </CardContent>
        <CardFooter className="flex-col items-start text-sm text-muted-foreground">
          <p>
            {t("noAccount")}{" "}
            <Link
              href="/sign-up"
              className="inline-block py-3 text-foreground underline underline-offset-4"
            >
              {t("signUpLink")}
            </Link>
          </p>
          <PoolLine />
        </CardFooter>
      </Card>
    </CheckInboxInstead>
  );
}
