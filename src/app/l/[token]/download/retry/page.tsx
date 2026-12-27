import type { Metadata } from "next";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { LinkUnavailable, ListenFooter, ListenShell } from "@/components/listen/listen-layout";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { openListenLinkForRender } from "@/server/services/listening";
import { hasOptedOut, optOutSenderName } from "@/server/services/opt-out";

/** Waits for the token, like its layout: a layout's `instant` does not cover its pages. */
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("listen");
  // The same title as the listening page, open or not, so it reveals nothing.
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/**
 * Where a press on Download lands when the recipient's own copy could not be
 * made. The file is never sent without its mark, so this page says what to do
 * instead of failing quietly. Opening it records nothing.
 */
export default async function DownloadRetryRoute({
  params,
}: PageProps<"/l/[token]/download/retry">) {
  const t = await getTranslations("common");
  return (
    <Suspense
      fallback={
        <ListenShell>
          <PageLoading>{t("loading")}</PageLoading>
        </ListenShell>
      }
    >
      <Retry params={params} />
    </Suspense>
  );
}

async function Retry({ params }: Pick<PageProps<"/l/[token]/download/retry">, "params">) {
  const { token } = await params;
  // Whether the link is still open depends on the clock.
  await io();
  const link = await openListenLinkForRender(token);
  if (!link?.allowDownload) return <LinkUnavailable />;
  const [t, optedOut, artist] = await Promise.all([
    getTranslations("listen.download"),
    hasOptedOut(token),
    optOutSenderName(token),
  ]);
  return (
    <ListenShell>
      <div className="flex flex-col gap-3">
        <h1 className="font-pixel text-4xl">{t("retryTitle")}</h1>
        <p className="text-muted-foreground">{t("retryDescription")}</p>
      </div>
      {/* A plain link: this page must not be prefetched or kept by the router. */}
      <a href={`/l/${token}`} className={`${buttonVariants({ variant: "outline" })} self-start`}>
        {t("retryBack")}
      </a>
      <ListenFooter basePath={`/l/${token}`} optedOutOf={optedOut ? { artist } : null} />
    </ListenShell>
  );
}
