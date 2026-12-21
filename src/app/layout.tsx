import type { Metadata, Viewport } from "next";
import { GeistPixelSquare } from "geist/font/pixel/square";
import { GeistSans } from "geist/font/sans";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { getDirection } from "@/i18n/config";
import { cn } from "@/lib/utils";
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
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
