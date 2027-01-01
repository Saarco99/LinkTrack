import type { Metadata, Viewport } from "next";
import { GeistPixelSquare } from "geist/font/pixel/square";
import { GeistSans } from "geist/font/sans";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { pickMessages, ROOT_MESSAGES } from "@/i18n/client-messages";
import { getDirection } from "@/i18n/config";
import { cn } from "@/lib/utils";
import { APP_THEME_STYLESHEET } from "@/server/domain/site-theme";
import { LINKTRACK_PAGE_COLOR } from "@/server/domain/listening-look";
import { headingFontVariables } from "./heading-fonts";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: t("title"),
    description: t("description"),
    // iOS reads these, not the manifest, when the app is added to the home screen.
    appleWebApp: { capable: true, title: t("title"), statusBarStyle: "black" },
  };
}

export const viewport: Viewport = { themeColor: LINKTRACK_PAGE_COLOR };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  return (
    <html
      lang={locale}
      dir={getDirection(locale)}
      className={cn(
        "dark h-full font-sans antialiased",
        GeistSans.variable,
        GeistPixelSquare.variable,
        headingFontVariables,
      )}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {/*
         * The person's theme (Settings → Appearance). React puts it in <head>, where it
         * holds the first paint until it has loaded: no flash of Studio, no script needed.
         */}
        <link rel="stylesheet" href={APP_THEME_STYLESHEET} precedence="app-theme" />
        {/* Only the error page's, or every page would carry them all: each area adds its own (ClientMessages, AppTexts). */}
        <NextIntlClientProvider messages={pickMessages(await getMessages(), ROOT_MESSAGES)}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
