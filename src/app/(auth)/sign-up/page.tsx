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
import { SignUpForm } from "./sign-up-form";
import { SignUpOrClosed } from "./sign-up-or-closed";

// Sent in one piece, so nothing moves while it loads: see ../layout.tsx.
export const instant = false;

export default async function SignUpPage() {
  const [t, tInbox] = await Promise.all([
    getTranslations("auth.signUp"),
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
            <PageTitle tagline="signUp" size="sm">
              {t("title")}
            </PageTitle>
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SignUpOrClosed>
            <GoogleSignInSection />
            <SignUpForm />
          </SignUpOrClosed>
        </CardContent>
        <CardFooter className="flex-col items-start text-sm text-muted-foreground">
          <p>
            {t("haveAccount")}{" "}
            <Link
              href="/sign-in"
              className="inline-block py-3 text-foreground underline underline-offset-4"
            >
              {t("signInLink")}
            </Link>
          </p>
          <PoolLine />
        </CardFooter>
      </Card>
    </CheckInboxInstead>
  );
}
