import { ActionForm } from "@/components/action-form";
import { X } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import { DeviceTime } from "@/components/device-time";
import { AutoRefresh } from "@/components/auto-refresh";
import { BounceBadge, BounceReasonText } from "@/components/bounce-notice";
import { SampleBadge } from "../sample-data/sample-badge";
import { ContactAvatar } from "@/components/contact-avatar";
import { FilterPanel } from "@/components/filter-panel";
import { ByHandLine } from "@/components/by-hand-line";
import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { requireMember } from "@/server/auth/session";
import type { DeliveryFailureCode } from "@/server/channels/types";
import {
  parseSubjectValue,
  subjectValue,
  type CampaignSubject,
} from "@/server/domain/campaign-subject";
import { messageLabel, messageLabelVariant } from "@/server/domain/message-label";
import { MESSAGE_STATES } from "@/server/domain/message-state";
import { computeSentTiles, type SentTile, type SentTileKey } from "@/server/domain/sent-tiles";
import { ASSISTED_CHANNELS } from "@/server/domain/assisted-queue";
import { countAssistedByChannel } from "@/server/repositories/assisted-queue";
import { listDownloadEnabledMessages } from "@/server/repositories/listen-links";
import { getSentTilesChoice } from "@/server/repositories/member-preferences";
import {
  getLastStartedCampaign,
  getSentFilterOptions,
  getSentTileCounts,
  hasMessages,
  listSentMessages,
  SENT_PAGE_SIZE,
  type SentFilters,
  type SentMessageRow,
} from "@/server/repositories/sent";
import { subjectHref } from "../campaigns/labels";
import { markMessageSentAction, reopenMessageAction } from "../campaigns/actions";
import { SentTilesEditor } from "./sent-tiles-editor";

const stateSchema = z.enum(MESSAGE_STATES);
const resultSchema = z.enum(["not_opened", "played", "replied", "needs_attention", "bounced"]);

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function parsePage(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 10_000) : 1;
}

/** The track or release in the filters; the form lists both in one menu. */
function filterSubject({ trackId, releaseId }: SentFilters): CampaignSubject | null {
  if (releaseId) return { releaseId };
  return trackId ? { trackId } : null;
}

function buildHref(filters: SentFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.state) params.set("state", filters.state);
  if (filters.campaignId) params.set("campaign", filters.campaignId);
  const subject = filterSubject(filters);
  if (subject) params.set("track", subjectValue(subject));
  if (filters.result) params.set("result", filters.result);
  if (filters.messageId) params.set("message", filters.messageId);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/sent?${query}` : "/sent";
}

export default async function SentPage({ searchParams }: PageProps<"/sent">) {
  const common = await getTranslations("common");
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageTitle tagline="sent">{(await getTranslations("sent"))("title")}</PageTitle>
      </div>
      <Suspense fallback={<PageLoading>{common("loading")}</PageLoading>}>
        <SentContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/**
 * One press shows only the campaign that went out last; pressing it again
 * shows every campaign. The other filters stay as they are.
 */
async function LastCampaignShortcut({
  campaign,
  filters,
}: {
  campaign: { id: string; name: string };
  filters: SentFilters;
}) {
  const t = await getTranslations("sent.filters");
  const on = filters.campaignId === campaign.id;
  const others: SentFilters = { ...filters };
  delete others.campaignId;
  const href = buildHref(on ? others : { ...others, campaignId: campaign.id }, 1);
  return (
    <Link
      href={href}
      className={cn(
        buttonVariants({ variant: on ? "default" : "outline" }),
        "max-w-full self-start",
      )}
    >
      <span className="truncate">{t("lastCampaign", { name: campaign.name })}</span>
      {on ? (
        <>
          <X aria-hidden className="size-4 shrink-0" />
          <span className="sr-only">{t("lastCampaignOff")}</span>
        </>
      ) : null}
    </Link>
  );
}

async function SentContent({ searchParams }: Pick<PageProps<"/sent">, "searchParams">) {
  const [query, { user, membership }, t] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("sent"),
  ]);
  const parsedState = stateSchema.safeParse(first(query.state));
  const parsedResult = resultSchema.safeParse(first(query.result));
  const campaign = first(query.campaign);
  const messageId = z.uuid().safeParse(first(query.message));
  const subject = parseSubjectValue(first(query.track));
  const filters: SentFilters = {
    page: parsePage(first(query.page)),
    ...(parsedState.success ? { state: parsedState.data } : {}),
    ...(campaign && z.uuid().safeParse(campaign).success ? { campaignId: campaign } : {}),
    ...subject,
    ...(messageId.success ? { messageId: messageId.data } : {}),
    ...(parsedResult.success ? { result: parsedResult.data } : {}),
  };
  const [page, counts, tileChoice, options, lastCampaign] = await Promise.all([
    listSentMessages(membership.workspaceId, filters),
    getSentTileCounts(membership.workspaceId, filters),
    getSentTilesChoice(membership.workspaceId, user.id),
    getSentFilterOptions(membership.workspaceId),
    getLastStartedCampaign(membership.workspaceId),
  ]);
  // Squares and filters over nothing at all would only say zero.
  if (page.rows.length === 0 && !(await hasMessages(membership.workspaceId))) {
    return (
      <EmptyState
        action={
          <Link href="/campaigns/new" className={buttonVariants()}>
            {t("start")}
          </Link>
        }
      >
        {t("nothingYet")}
      </EmptyState>
    );
  }
  const activeFilters = [
    filters.messageId,
    filters.state,
    filters.campaignId,
    subject,
    filters.result,
  ].filter(Boolean).length;
  const filtered = activeFilters > 0;
  const byHand = await countAssistedByChannel(membership.workspaceId);
  const waitingByHand = [...byHand.values()].reduce((sum, count) => sum + count, 0);
  const downloadsOn = await listDownloadEnabledMessages(
    membership.workspaceId,
    page.rows.map((row) => row.id),
  );

  return (
    <div className="flex flex-col gap-6">
      {page.hasPending ? <AutoRefresh active /> : null}
      {filters.messageId ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          {t("filters.oneMessage")}
          <Link href="/sent" className={buttonVariants({ variant: "outline", size: "sm" })}>
            {t("filters.clear")}
          </Link>
        </p>
      ) : null}
      {lastCampaign && !filters.messageId ? (
        <LastCampaignShortcut campaign={lastCampaign} filters={filters} />
      ) : null}
      <FilterPanel
        toggle={t("filters.toggle")}
        activeCount={activeFilters}
        activeLabel={t("filters.active", { count: activeFilters })}
      >
        <form
          method="get"
          className="flex flex-wrap items-end gap-3 pixel-box border bg-card p-4"
          aria-label={t("filters.label")}
        >
          <label className="flex min-w-36 flex-1 flex-col gap-1 text-sm">
            <span>{t("filters.state")}</span>
            <NativeSelect name="state" defaultValue={filters.state ?? ""} className="w-full">
              <NativeSelectOption value="">{t("filters.allStates")}</NativeSelectOption>
              {MESSAGE_STATES.map((state) => (
                <NativeSelectOption key={state} value={state}>
                  {t(`filters.stateOptions.${state}`)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-sm">
            <span>{t("filters.campaign")}</span>
            <NativeSelect
              name="campaign"
              defaultValue={filters.campaignId ?? ""}
              className="w-full"
            >
              <NativeSelectOption value="">{t("filters.allCampaigns")}</NativeSelectOption>
              {options.campaigns.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {item.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label className="flex min-w-36 flex-1 flex-col gap-1 text-sm">
            <span>
              {t(options.releases.length > 0 ? "filters.trackOrRelease" : "filters.track")}
            </span>
            <NativeSelect
              name="track"
              defaultValue={subject ? subjectValue(subject) : ""}
              className="w-full"
            >
              <NativeSelectOption value="">{t("filters.allTracks")}</NativeSelectOption>
              {options.tracks.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {item.title}
                </NativeSelectOption>
              ))}
              {options.releases.length > 0 ? (
                <NativeSelectOptGroup label={t("filters.releases")}>
                  {options.releases.map((item) => (
                    <NativeSelectOption key={item.id} value={subjectValue({ releaseId: item.id })}>
                      {item.title}
                    </NativeSelectOption>
                  ))}
                </NativeSelectOptGroup>
              ) : null}
            </NativeSelect>
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-sm">
            <span>{t("filters.result")}</span>
            <NativeSelect name="result" defaultValue={filters.result ?? ""} className="w-full">
              <NativeSelectOption value="">{t("filters.allResults")}</NativeSelectOption>
              {(["not_opened", "played", "replied", "needs_attention", "bounced"] as const).map(
                (result) => (
                  <NativeSelectOption key={result} value={result}>
                    {t(`results.${result}`)}
                  </NativeSelectOption>
                ),
              )}
            </NativeSelect>
          </label>
          <input type="hidden" name="page" value="1" />
          <Button type="submit">{t("filters.apply")}</Button>
          {Object.keys(query).length > 0 ? (
            <Link href="/sent" className={buttonVariants({ variant: "outline" })}>
              {t("filters.clear")}
            </Link>
          ) : null}
        </form>
      </FilterPanel>
      <SentTiles
        tiles={computeSentTiles(counts, tileChoice)}
        choice={tileChoice}
        filtered={filtered}
        isSample={counts.isSample}
      />
      {waitingByHand > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 pixel-box border border-signal bg-card p-4">
          <p className="text-sm">
            <ByHandLine
              count={waitingByHand}
              channels={ASSISTED_CHANNELS.filter((channel) => byHand.has(channel))}
            />
          </p>
          <Link href="/sent/queue" className={buttonVariants({ size: "sm" })}>
            {t("queueOpen")}
          </Link>
        </div>
      ) : null}

      {page.rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3 pixel-box border p-6">
          <p className="text-muted-foreground">{t("empty")}</p>
          {filtered ? (
            // The filters are folded away on a phone, and their own link with them.
            <Link href="/sent" className={cn(buttonVariants({ variant: "outline" }), "sm:hidden")}>
              {t("filters.clear")}
            </Link>
          ) : null}
        </div>
      ) : (
        <ol className="flex flex-col gap-3">
          {page.rows.map((row) => (
            <li key={row.id}>
              <SentMessageCard
                row={row}
                showDownloads={downloadsOn.has(row.id) || row.downloads > 0}
              />
            </li>
          ))}
        </ol>
      )}
      {page.pageCount > 1 ? (
        <nav aria-label={t("pagination.label")} className="flex items-center justify-between gap-4">
          <span className="text-sm text-muted-foreground">
            {t("pagination.range", {
              start: (page.page - 1) * SENT_PAGE_SIZE + 1,
              end: Math.min(page.page * SENT_PAGE_SIZE, page.total),
              total: page.total,
            })}
          </span>
          <div className="flex gap-2">
            <Link
              aria-disabled={page.page <= 1}
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={buildHref(filters, Math.max(1, page.page - 1))}
              tabIndex={page.page <= 1 ? -1 : undefined}
            >
              {t("pagination.previous")}
            </Link>
            <Link
              aria-disabled={page.page >= page.pageCount}
              className={buttonVariants({ variant: "outline", size: "sm" })}
              href={buildHref(filters, Math.min(page.pageCount, page.page + 1))}
              tabIndex={page.page >= page.pageCount ? -1 : undefined}
            >
              {t("pagination.next")}
            </Link>
          </div>
        </nav>
      ) : null}
    </div>
  );
}

async function SentTiles({
  tiles,
  choice,
  filtered,
  isSample,
}: {
  tiles: SentTile[];
  choice: SentTileKey[];
  filtered: boolean;
  /** The numbers come from the sample data; they never mix with real ones. */
  isSample: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations("sent.tiles"), getFormatter()]);
  return (
    <section aria-labelledby="sent-tiles-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="sent-tiles-heading" className="font-pixel text-lg">
          {t("heading")}
        </h2>
        {filtered ? <Badge>{t("filteredBadge")}</Badge> : null}
        {isSample ? <SampleBadge /> : null}
        <p className="text-sm text-muted-foreground">
          {filtered ? t("scopeFiltered") : t("scopeAll")}
        </p>
      </div>
      {tiles.length === 0 ? (
        <p className="pixel-box border p-4 text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul aria-label={t("listLabel")} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiles.map((tile) => (
            <li
              key={tile.key}
              className="pixel-box flex min-h-24 flex-col justify-between gap-1 border bg-card p-3"
            >
              <span className="font-pixel text-xs text-muted-foreground">
                {t(`labels.${tile.key}`)}
              </span>
              <span className="font-pixel text-3xl">{format.number(tile.value)}</span>
              {tile.kind === "share" ? (
                <span className="text-xs text-muted-foreground">
                  {tile.percent === null
                    ? t("nobodyReached")
                    : t("share", { percent: tile.percent, total: tile.total })}
                </span>
              ) : null}
              {tile.key === "wentToSoundCloud" ? (
                <span className="text-xs text-muted-foreground">{t("notAPlay")}</span>
              ) : null}
              {!tile.filtered ? (
                <span className="text-xs text-muted-foreground">{t("notFiltered")}</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <SentTilesEditor selected={choice} />
    </section>
  );
}

async function SentMessageCard({
  row,
  showDownloads,
}: {
  row: SentMessageRow;
  /** False when the link never allowed downloads: the count could only be 0. */
  showDownloads: boolean;
}) {
  const t = await getTranslations("sent");
  const label = messageLabel({
    ...row,
    replied: row.replyReceivedAt !== null,
    bounced: row.bounceReason !== null,
  });
  const name = row.contactName ?? t("unknownContact");
  const needsAttention = row.state === "failed" || row.errorCode === "delivery_unknown";
  const tReview = needsAttention ? await getTranslations("campaigns.review") : null;
  const feedbackResult = [
    row.feedbackRating === null ? null : `${row.feedbackRating}/5`,
    row.feedbackWillPlay
      ? t(`${row.releaseId === null ? "willPlay" : "willPlayRelease"}.${row.feedbackWillPlay}`)
      : null,
  ]
    .filter((value): value is string => value !== null)
    .join(" · ");
  return (
    <article id={row.id} className="flex flex-col gap-3 pixel-box border bg-card p-4">
      <header className="flex flex-wrap items-center gap-3">
        <ContactAvatar url={row.avatarUrl} />
        {/* A floor on the width: on a phone the badge and date wrap below
            instead of squeezing these lines to one word each. */}
        <div className="min-w-0 flex-1 basis-48">
          {row.contactId ? (
            <Link
              href={`/contacts/${row.contactId}`}
              className="font-medium hover:underline pointer-coarse:inline-block pointer-coarse:py-2.5"
            >
              {name}
            </Link>
          ) : (
            <span className="font-medium">{name}</span>
          )}
          <p className="text-sm text-muted-foreground">
            <Link href={subjectHref(row)} className="hover:underline">
              {row.trackTitle}
              {row.trackVersion ? ` (${row.trackVersion})` : ""}
            </Link>
            {" · "}
            <Link
              href={`/campaigns/${row.campaignId}/review#${row.id}`}
              className="hover:underline"
            >
              {row.campaignName}
            </Link>
            {" · "}
            {t(`channels.${row.channel}`)}
          </p>
        </div>
        {row.isSample ? <SampleBadge /> : null}
        {label === "bounced" ? (
          <BounceBadge />
        ) : (
          <Badge variant={needsAttention ? "destructive" : messageLabelVariant(label)}>
            {t(`states.${label}`)}
          </Badge>
        )}
        {/* The label is one word: the furthest thing they did. These say the rest. */}
        {row.state === "sent" && row.downloads > 0 ? (
          <Badge variant="outline">{t("tags.downloaded")}</Badge>
        ) : null}
        {row.state === "sent" && row.comment ? (
          <Badge variant="outline">{t("tags.commented")}</Badge>
        ) : null}
        <span className="text-sm text-muted-foreground">
          {row.sentAt ? <DeviceTime at={row.sentAt} /> : t("notSent")}
        </span>
      </header>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border pt-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
        <Result label={t("outcomes.opened")}>
          {row.firstViewedAt ? <DeviceTime at={row.firstViewedAt} dayOnly /> : t("outcomes.no")}
          {row.soundcloudOpenedAt ? (
            <Badge
              variant="secondary"
              className="mt-1 block w-fit"
              title={t("outcomes.wentToSoundCloudHint")}
            >
              {t("outcomes.wentToSoundCloud")}
            </Badge>
          ) : null}
        </Result>
        <Result label={t("outcomes.plays")}>{row.plays}</Result>
        <Result label={t("outcomes.depth")}>
          {/* Nothing was played: "0%" would read as if they had listened. */}
          {row.plays === 0 && row.maxDepthPercent === 0
            ? t("outcomes.no")
            : row.maxDepthPercent === 100
              ? t("outcomes.toTheEnd")
              : row.maxDepthPercent === 0
                ? t("outcomes.underQuarter")
                : `${row.maxDepthPercent}%`}
        </Result>
        {showDownloads ? <Result label={t("outcomes.downloads")}>{row.downloads}</Result> : null}
        <Result label={t("outcomes.feedback")}>
          {feedbackResult || (row.comment ? null : t("outcomes.no"))}
          {row.comment ? (
            <Link
              href={`/campaigns/${row.campaignId}/review#words-${row.recipientId}`}
              className="line-clamp-2 hover:underline"
            >
              “{row.comment}”
            </Link>
          ) : null}
        </Result>
        <Result label={t("outcomes.reply")}>
          {row.replySnippet ? (
            <span className="line-clamp-2" title={row.replySnippet}>
              {row.replySnippet}
            </span>
          ) : row.replyReceivedAt ? (
            t("outcomes.replied")
          ) : (
            t("outcomes.no")
          )}
        </Result>
      </dl>

      {row.bounceReason ? (
        <div className="border-t border-border pt-3">
          <BounceReasonText reason={row.bounceReason} contactId={row.contactId} />
        </div>
      ) : null}
      {needsAttention ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          {row.bounceReason ? null : (
            <p className="text-sm text-destructive">
              <FailureReason code={row.errorCode} />
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {row.errorCode === "delivery_unknown" ? (
              <ActionForm action={markMessageSentAction.bind(null, row.id)}>
                <Button type="submit" size="sm">
                  {tReview?.("markSent")}
                </Button>
              </ActionForm>
            ) : null}
            <ActionForm action={reopenMessageAction.bind(null, row.id)}>
              <Button type="submit" size="sm" variant="outline">
                {tReview?.("reopen")}
              </Button>
            </ActionForm>
          </div>
        </div>
      ) : null}
      {row.state === "awaiting_manual" ? (
        <div className="border-t border-border pt-3">
          <Link
            href={`/sent/queue?campaign=${row.campaignId}`}
            className={buttonVariants({ size: "sm" })}
          >
            {t("queueOpen")}
          </Link>
        </div>
      ) : null}
    </article>
  );
}

function Result({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}

const DELIVERY_FAILURES = new Set<string>([
  "host_not_found",
  "unreachable",
  "timeout",
  "tls_error",
  "auth_failed",
  "protocol_error",
  "connection_lost",
  "sender_refused",
  "recipient_refused",
  "message_refused",
  "invalid_message",
  "access_revoked",
  "rate_limited",
  "unexpected",
] satisfies DeliveryFailureCode[]);

async function FailureReason({ code }: { code: string | null }) {
  const [tReview, tResults] = await Promise.all([
    getTranslations("campaigns.review"),
    getTranslations("emailAccount.results"),
  ]);
  if (code === "delivery_unknown") return tReview("failure.delivery_unknown");
  if (code === "link_revoked") return tReview("failure.link_revoked");
  if (code === "link_expired") return tReview("failure.link_expired");
  if (code === "follow_up_not_needed") return tReview("failure.follow_up_not_needed");
  if (code === "credentials_unreadable") return tReview("failure.credentials_unreadable");
  const safeCode =
    code && DELIVERY_FAILURES.has(code) ? (code as DeliveryFailureCode) : "unexpected";
  return tReview("failure.generic", { reason: tResults(safeCode) });
}
