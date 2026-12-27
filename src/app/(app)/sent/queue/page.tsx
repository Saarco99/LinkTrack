import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { env } from "@/lib/env";
import { catalogLinesFor } from "@/server/services/catalog";
import { requireMember } from "@/server/auth/session";
import { ASSISTED_CHANNELS, instagramChatOpens } from "@/server/domain/assisted-queue";
import { LISTEN_LINK_MASK, renderPreview } from "@/server/domain/merge-fields";
import { appendOptOutFooter, optOutPageUrl } from "@/server/domain/unsubscribe";
import { countAssistedByChannel, listAssistedQueue } from "@/server/repositories/assisted-queue";
import { getCampaign } from "@/server/repositories/campaigns";
import { getWorkspaceOptOut } from "@/server/repositories/deliverability-settings";
import { defaultOptOutLine } from "@/server/services/opt-out-line";
import { AssistedQueue, type QueueItemView } from "./assisted-queue";

// The chats open without `noreferrer`, or the browser would not say whether the
// tab opened (assisted-queue.tsx). This keeps the other site from seeing where
// the artist came from.
export const metadata: Metadata = { referrer: "same-origin" };

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function SendByHandPage({ searchParams }: PageProps<"/sent/queue">) {
  const [t, common] = await Promise.all([getTranslations("queue"), getTranslations("common")]);
  return (
    <>
      <PageTitle tagline="queue">{t("title")}</PageTitle>
      <Suspense fallback={<PageLoading>{common("loading")}</PageLoading>}>
        <QueueContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function QueueContent({ searchParams }: Pick<PageProps<"/sent/queue">, "searchParams">) {
  const [query, { membership }, t, requestHeaders] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("queue"),
    headers(),
  ]);
  const chatOpens = instagramChatOpens(requestHeaders.get("user-agent"));
  const workspaceId = membership.workspaceId;
  const requested = first(query.campaign);
  const campaignId = requested && z.uuid().safeParse(requested).success ? requested : undefined;
  const channel = ASSISTED_CHANNELS.find((one) => one === first(query.channel)) ?? null;
  const [items, counts, campaign, optOut] = await Promise.all([
    listAssistedQueue(workspaceId, { campaignId, channel: channel ?? undefined }),
    countAssistedByChannel(workspaceId, { campaignId }),
    campaignId ? getCampaign(workspaceId, campaignId) : null,
    getWorkspaceOptOut(workspaceId),
  ]);

  const channels = ASSISTED_CHANNELS.map((one) => ({
    channel: one,
    count: counts.get(one) ?? 0,
  })).filter((one) => one.count > 0 || one.channel === channel);

  // The artist sees each message as it will read, with the private link masked
  // until they copy it.
  const appUrl = env().APP_URL;
  const footer = {
    line: optOut ? optOut.line : defaultOptOutLine(),
    url: optOutPageUrl(appUrl, LISTEN_LINK_MASK),
    mailingAddress: null,
  };
  const catalogLines = await catalogLinesFor(
    workspaceId,
    items.flatMap((item) => (item.contactId ? [item.contactId] : [])),
  );
  const views: QueueItemView[] = items.map((item) => {
    const line = item.contactId ? catalogLines.get(item.contactId) : undefined;
    const catalog = line === undefined ? null : { line };
    const preview =
      item.body === null ? null : renderPreview(item.body, appUrl, catalog, item.kind);
    const throughProfile = item.channel === "instagram" && !chatOpens;
    return {
      messageId: item.messageId,
      name: item.name || t("erased"),
      channel: item.channel,
      followUp: item.kind === "follow_up",
      campaignName: item.campaignName,
      trackTitle: item.trackVersion ? `${item.trackTitle} (${item.trackVersion})` : item.trackTitle,
      preview: preview?.ok ? appendOptOutFooter(preview.body, footer) : null,
      profileUrl: throughProfile ? item.instagramProfileUrl : item.profileUrl,
      opens: throughProfile ? "instagram_profile" : item.channel,
      instagramProfileUrl: throughProfile ? null : item.instagramProfileUrl,
      copied: item.copied,
      outdated: item.outdated,
      notContactable: item.notContactable,
    };
  });

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-2xl text-muted-foreground">{t("intro")}</p>
      {campaignId ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span>{t("forCampaign", { campaign: campaign?.name ?? "" })}</span>
          <Link href="/sent/queue" className="text-primary hover:underline">
            {t("showAll")}
          </Link>
          <Link href={`/campaigns/${campaignId}/review`} className="text-primary hover:underline">
            {t("backToCampaign")}
          </Link>
        </p>
      ) : null}
      <AssistedQueue
        // Another list starts from the top.
        key={`${campaignId ?? ""} ${channel ?? ""}`}
        items={views}
        channels={channels}
        channel={channel}
        campaignId={campaignId ?? null}
      />
    </div>
  );
}
