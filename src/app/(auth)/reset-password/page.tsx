import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ExpiredLink, ResetPasswordForm } from "./reset-password-form";

// The URL carries the reset token: never send it on as a Referer.
export const metadata: Metadata = { referrer: "no-referrer" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const t = await getTranslations("auth.resetPassword");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <PageTitle tagline="resetPassword" size="sm">
            {t("title")}
          </PageTitle>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense fallback={null}>
          <ResetContent searchParams={searchParams} />
        </Suspense>
      </CardContent>
    </Card>
  );
}

async function ResetContent({ searchParams }: Pick<PageProps<"/reset-password">, "searchParams">) {
  const params = await searchParams;
  // Better Auth redirects here with ?token= for a valid link, ?error= otherwise.
  const token = typeof params.token === "string" ? params.token : "";
  if (params.error !== undefined || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    return <ExpiredLink />;
  }
  return <ResetPasswordForm token={token} />;
}
