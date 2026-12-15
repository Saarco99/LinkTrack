import { PageTitle } from "@/components/page-title";
import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TwoFactorForm } from "./two-factor-form";

export default async function TwoFactorPage() {
  const t = await getTranslations("auth.twoFactor");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <PageTitle tagline="twoFactor" size="sm">
            {t("title")}
          </PageTitle>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <TwoFactorForm />
      </CardContent>
    </Card>
  );
}
