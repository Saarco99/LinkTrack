import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { currentSignUpDecision } from "@/server/services/workspaces";
import { CheckInboxInstead } from "../check-inbox";
import { GoogleSignInSection } from "../google-sign-in-section";
import { SignUpForm } from "./sign-up-form";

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
          <SignUpOrClosed />
        </CardContent>
        <CardFooter className="gap-1 text-sm text-muted-foreground">
          {t("haveAccount")}
          <Link href="/sign-in" className="py-3 text-foreground underline underline-offset-4">
            {t("signInLink")}
          </Link>
        </CardFooter>
      </Card>
    </CheckInboxInstead>
  );
}

const CLOSED_MESSAGE = {
  signup_closed: "signupClosed",
  personal_copy: "personalCopy",
  account_limit: "accountLimit",
} as const;

/**
 * Decided on the server: with the instance mailer on, Better Auth answers a
 * refused sign-up like a successful one (no enumeration), so the form alone
 * would show "Check your inbox" on a closed instance.
 */
async function SignUpOrClosed() {
  await connection();
  const decision = await currentSignUpDecision();
  if (decision.allowed) {
    return (
      <div className="flex flex-col gap-4">
        <GoogleSignInSection />
        <SignUpForm />
      </div>
    );
  }
  const t = await getTranslations("auth.errors");
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {t(CLOSED_MESSAGE[decision.reason])}
    </p>
  );
}
