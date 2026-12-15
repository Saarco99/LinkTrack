import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TwoFactorForm } from "./two-factor-form";

export default async function TwoFactorPage() {
  const t = await getTranslations("auth.twoFactor");
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="font-pixel text-2xl">{t("title")}</h1>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <TwoFactorForm />
      </CardContent>
    </Card>
  );
}
