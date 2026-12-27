import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Where a confirmation link lands. Better Auth has already confirmed the
 * address, or added ?error= when the link failed. Either way the artist signs
 * in next, so an account with two-factor authentication still asks for a code.
 */
export default function EmailVerifiedPage({ searchParams }: PageProps<"/email-verified">) {
  return (
    <Suspense fallback={null}>
      <Outcome searchParams={searchParams} />
    </Suspense>
  );
}

async function Outcome({ searchParams }: Pick<PageProps<"/email-verified">, "searchParams">) {
  const [params, t] = await Promise.all([searchParams, getTranslations("auth.emailVerified")]);
  const failed = params.error !== undefined;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <PageTitle tagline={failed ? "emailNotVerified" : "emailVerified"} size="sm">
            {failed ? t("failedTitle") : t("title")}
          </PageTitle>
        </CardTitle>
        <CardDescription>{failed ? t("failedDescription") : t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Link href="/sign-in" className={buttonVariants({ className: "w-full" })}>
          {t("signIn")}
        </Link>
      </CardContent>
    </Card>
  );
}
