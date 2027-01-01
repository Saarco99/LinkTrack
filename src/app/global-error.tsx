"use client";

import { GeistPixelSquare } from "geist/font/pixel/square";
import { GeistSans } from "geist/font/sans";
import { ErrorView } from "@/components/error-view";
import { defaultLocale, getDirection } from "@/i18n/config";
import { cn } from "@/lib/utils";
import { GLOBAL_ERROR_TEXTS } from "./global-error-texts";
import "./globals.css";

/** Only when the root layout itself fails: this page then brings its own document. */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html
      lang={defaultLocale}
      dir={getDirection(defaultLocale)}
      className={cn(
        "dark h-full font-sans antialiased",
        GeistSans.variable,
        GeistPixelSquare.variable,
      )}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <title>{GLOBAL_ERROR_TEXTS.title}</title>
        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-5 py-16">
          <ErrorView retry={retry} texts={GLOBAL_ERROR_TEXTS} />
        </main>
      </body>
    </html>
  );
}
