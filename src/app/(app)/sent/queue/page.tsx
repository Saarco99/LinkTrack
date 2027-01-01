import { ActionForm } from "@/components/action-form";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { Button } from "@/components/ui/button";
import { env } from "@/lib/env";
import { catalogLinesFor } from "@/server/services/catalog";
import { requireMember } from "@/server/auth/session";
import {
  ASSISTED_CHANNELS,
  instagramChatOpens,
  type AssistedChannel,
} from "@/server/domain/assisted-queue";
import { LISTEN_LINK_MASK, renderPreview } from "@/server/domain/merge-fields";
import { appendOptOutFooter, optOutPageUrl } from "@/server/domain/unsubscribe";
import {
  countAssistedByChannel,
  hasSentByHand,
  listAssistedQueue,
  type AssistedQueueItem,
} from "@/server/repositories/assisted-queue";
import { getCampaign } from "@/server/repositories/campaigns";
import { getWorkspaceOptOut } from "@/server/repositories/deliverability-settings";
import { defaultOptOutLine } from "@/server/services/opt-out-line";
import { clearTakenOffAction } from "./actions";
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
  const [waiting, counts, campaign, optOut, knowsHow] = await Promise.all([
    listAssistedQueue(workspaceId, { campaignId, channel: channel ?? undefined }),
    countAssistedByChannel(workspaceId, { campaignId }),
    campaignId ? getCampaign(workspaceId, campaignId) : null,
    getWorkspaceOptOut(workspaceId),
    hasSentByHand(workspaceId),
  ]);
  const items = waiting.filter((item) => item.notContactable === null);
  const takenOff = waiting.filter((item) => item.notContactable !== null);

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
      campaignId: item.campaignId,
      campaignName: item.campaignName,
      trackTitle: item.trackVersion ? `${item.trackTitle} (${item.trackVersion})` : item.trackTitle,
      preview: preview?.ok ? appendOptOutFooter(preview.body, footer) : null,
      profileUrl: throughProfile ? item.instagramProfileUrl : item.profileUrl,
      opens: throughProfile ? "instagram_profile" : item.channel,
      instagramProfileUrl: throughProfile ? null : item.instagramProfileUrl,
      copied: item.copied,
      outdated: item.outdated,
      opened: item.opened,
    };
  });

  return (
    <div className="flex flex-col gap-6">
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
        knowsHow={knowsHow}
      />
      <TakenOff items={takenOff} campaignId={campaignId ?? null} channel={channel} />
      {/* The list's bar is fixed to the bottom; this keeps the last lines above it. */}
      {items.length > 0 ? <div aria-hidden className="h-32 shrink-0 sm:h-20" /> : null}
    </div>
  );
}

/** How many names one line says before it counts the rest. */
const NAMES_SHOWN = 5;

/** Who left the list because they may not be messaged, below it, and why. */
async function TakenOff({
  items,
  campaignId,
  channel,
}: {
  items: readonly AssistedQueueItem[];
  campaignId: string | null;
  channel: AssistedChannel | null;
}) {
  if (items.length === 0) return null;
  const [t, format] = await Promise.all([getTranslations("queue"), getFormatter()]);
  const lines = (["opted_out", "do_not_contact", "contact_gone"] as const).flatMap((reason) => {
    const own = items.filter((item) => item.notContactable === reason);
    if (own.length === 0) return [];
    const names = [...new Set(own.map((item) => item.name || t("erased")))];
    const shown = names.slice(0, NAMES_SHOWN);
    const more = names.length - shown.length;
    if (more > 0) shown.push(t("takenOff.others", { count: more }));
    return [
      t(`takenOff.${reason}`, {
        count: own.length,
        names: format.list(shown, { type: "conjunction" }),
      }),
    ];
  });
  return (
    <ActionForm
      action={clearTakenOffAction.bind(null, campaignId, channel)}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground"
    >
      <div className="flex min-w-0 flex-col gap-1">
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
      <Button type="submit" variant="outline" size="sm">
        {t("takenOff.clear")}
      </Button>
    </ActionForm>
  );
}
