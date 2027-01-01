import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChosenDoor, signUpHasDoors } from "@/components/public/pool-invite";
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

/** The form for people who send music: their account gets a workspace. */
export async function ArtistSignUp() {
  const [choseDoor, t, tInbox] = await Promise.all([
    signUpHasDoors(),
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
          {choseDoor ? <ChosenDoor door="send" /> : null}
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
        </CardFooter>
      </Card>
    </CheckInboxInstead>
  );
}
