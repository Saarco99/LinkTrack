"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ErrorPage } from "@/components/error-page";
import { buttonVariants } from "@/components/ui/button";

/** Inside the app, with its menu: music and uploads go on. */
export default function AppError({ retry }: { retry: () => void }) {
  const t = useTranslations("errorPage");
  return (
    <ErrorPage retry={retry}>
      <Link href="/dashboard" className={buttonVariants({ variant: "secondary" })}>
        {t("dashboard")}
      </Link>
    </ErrorPage>
  );
}
