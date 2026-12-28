"use client";

import { NextIntlClientProvider, useLocale } from "next-intl";
import type { ReactNode } from "react";
import texts from "@/i18n/app-texts/en";

/**
 * Gives the app's client components their texts from a file the browser keeps.
 * `ClientMessages` puts them in the page instead, on every full load: right for
 * the few texts of a listening page, too much for all of the app's.
 */
export function AppTexts({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale={useLocale()} messages={texts}>
      {children}
    </NextIntlClientProvider>
  );
}
