import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageLoading } from "@/components/pixel/page-loading";
import { linkIdOfSentKey } from "@/server/domain/sent-to-you";
import { optOutSenderName } from "@/server/services/opt-out";
import { confirmOptOutAction } from "./actions";
import { OptOutForm } from "./opt-out-form";

/** Waits for the token, like its layout: a layout's `instant` does not cover its pages. */
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("optOut");
  // The URL holds the recipient's token: keep it out of search engines and
  // Referer headers.
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
    // Not "no-referrer": listenResponseHeaders says why.
    referrer: "same-origin",
  };
}

/**
 * Opting out takes a click on the button: a GET changes nothing, because link
 * scanners open every URL in a message. Works for expired and revoked links.
 */
export default async function OptOutPage({ params }: PageProps<"/l/[token]/opt-out">) {
  const t = await getTranslations("common");
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center p-6">
      <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
        <OptOutContent params={params} />
      </Suspense>
    </main>
  );
}

async function OptOutContent({ params }: Pick<PageProps<"/l/[token]/opt-out">, "params">) {
  // Whether the link is still open depends on the time of the visit.
  await connection();
  const { token } = await params;
  const artistName = await optOutSenderName(token);
  return (
    <OptOutForm
      artistName={artistName}
      action={confirmOptOutAction.bind(null, token)}
      // Only while the page is open, which the name tells as well. What they
      // opened from "Sent to you" leaves that list with the opt-out.
      backHref={
        artistName === null
          ? null
          : linkIdOfSentKey(token)
            ? "/pool/inbox?show=sent"
            : `/l/${token}`
      }
    />
  );
}
