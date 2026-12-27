import type { Metadata } from "next";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { LinkUnavailable, ListenFooter, ListenShell } from "@/components/listen/listen-layout";
import { SoundCloudHandoff } from "@/components/listen/soundcloud-handoff";
import { PageLoading } from "@/components/pixel/page-loading";
import { loadSoundCloudHandoff } from "@/server/services/listening";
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
 * Where `{{soundcloud_link}}` leads. Rendering records nothing and carries no
 * SoundCloud URL: scanners fetch it too. The page's script records the press
 * and opens SoundCloud (ADR-0002, note of 2026-12-17).
 */
export default async function SoundCloudHandoffRoute({
  params,
  searchParams,
}: PageProps<"/l/[token]/soundcloud">) {
  const t = await getTranslations("common");
  return (
    <Suspense
      fallback={
        <ListenShell>
          <PageLoading>{t("loading")}</PageLoading>
        </ListenShell>
      }
    >
      <Handoff params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Handoff({
  params,
  searchParams,
}: Pick<PageProps<"/l/[token]/soundcloud">, "params" | "searchParams">) {
  const [{ token }, query] = await Promise.all([params, searchParams]);
  // The link's open state and the session signature depend on the clock.
  await io();
  const passed = typeof query.s === "string" ? query.s : null;
  const handoff = await loadSoundCloudHandoff(token, passed);
  if (!handoff) return <LinkUnavailable />;
  const [t, optedOut, artist] = await Promise.all([
    getTranslations("listen.soundcloud"),
    hasOptedOut(token),
    optOutSenderName(token),
  ]);
  return (
    <ListenShell>
      <div className="flex flex-col gap-3">
        <h1 className="font-pixel text-4xl">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      <SoundCloudHandoff token={token} sessionId={handoff.sessionId} />
      <ListenFooter basePath={`/l/${token}`} optedOutOf={optedOut ? { artist } : null} />
    </ListenShell>
  );
}
