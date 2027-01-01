"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ErrorView } from "@/components/error-view";

/**
 * What an `error.tsx` shows. It says and logs nothing about the error: its
 * text can hold an address or a name, and Next.js has logged it on the server.
 */
export function ErrorPage({ retry, children }: { retry: () => void; children?: ReactNode }) {
  const t = useTranslations("errorPage");
  return (
    <ErrorView
      retry={retry}
      texts={{ title: t("title"), body: t("body"), again: t("again"), noAnswer: t("noAnswer") }}
    >
      {children}
    </ErrorView>
  );
}
