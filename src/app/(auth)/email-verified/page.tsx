import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Where a confirmation link lands. Better Auth has already confirmed the
 * address and signed the artist in, or added ?error= when the link failed.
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
          <PageTitle tagline="emailVerified" size="sm">
            {failed ? t("failedTitle") : t("title")}
          </PageTitle>
        </CardTitle>
        <CardDescription>{failed ? t("failedDescription") : t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Link
          href={failed ? "/sign-in" : "/dashboard"}
          className={buttonVariants({ className: "w-full" })}
        >
          {failed ? t("signIn") : t("continue")}
        </Link>
      </CardContent>
    </Card>
  );
}
