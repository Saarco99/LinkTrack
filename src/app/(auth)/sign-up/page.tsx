import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { PageTitle } from "@/components/page-title";
import { Doors, signUpHasDoors } from "@/components/public/pool-invite";
import { ArtistSignUp } from "./artist-sign-up";

// Sent in one piece, so nothing moves while it loads: see ../layout.tsx.
export const instant = false;

/**
 * Asks what brings somebody here once the pool is open to everybody. Before
 * that, and where nobody can sign up, there is nothing to choose.
 */
export default async function SignUpPage() {
  if (!(await signUpHasDoors())) return <ArtistSignUp />;
  const t = await getTranslations("auth");
  return (
    <div className="flex flex-col gap-6">
      <PageTitle tagline="signUp" size="sm">
        {t("doors.question")}
      </PageTitle>
      <Doors />
      <p className="text-sm text-muted-foreground">
        {t("signUp.haveAccount")}{" "}
        <Link
          href="/sign-in"
          className="inline-block py-3 text-foreground underline underline-offset-4"
        >
          {t("signUp.signInLink")}
        </Link>
      </p>
    </div>
  );
}
