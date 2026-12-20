import { z } from "zod";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import { AutoRefresh } from "@/components/auto-refresh";
import { BounceBadge, BounceReasonText } from "@/components/bounce-notice";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { env } from "@/lib/env";
import type { DeliveryFailureCode } from "@/server/channels/types";
import { requireMember } from "@/server/auth/session";
import { inboxCheckTemplate } from "@/server/domain/deliverability";
import { detectProvider } from "@/server/domain/email-providers";
import {
  parseRerunNotice,
  RERUN_SKIP_REASONS,
  type RerunNotice,
} from "@/server/domain/campaign-rerun";
import type { ReceivedWarning } from "@/server/domain/campaigns";
import { followUpSentAfter } from "@/server/domain/follow-ups";
import { isKnownTimeZone } from "@/server/domain/morning-delivery";
import { normalizeLineBreaks } from "@/server/domain/message-compose";
import { previewStoredBody } from "@/server/domain/message-preview";
import {
  InboxCheckPanel,
  type InboxCheckSettings,
} from "@/components/deliverability/inbox-check-panel";
import { getCampaignReport, type CampaignReport } from "@/server/repositories/campaign-report";
import {
  type CampaignDetails,
  getCampaign,
  listCampaignRecipients,
  listReceivedTrack,
  renderProblemFor,
  type CampaignRecipientView,
  type RenderProblem,
} from "@/server/repositories/campaigns";
import {
  approveMessagesAction,
  cancelMessageAction,
  markMessageSentAction,
  markRepliedAction,
  reopenMessageAction,
  resetMessageTextAction,
  saveFollowUpScheduleAction,
  saveMessageTextAction,
  setDeliverInMorningAction,
} from "../../actions";
import { estimateDeliveryTimes } from "@/server/services/delivery-times";
import { DeliveryTime } from "./delivery-time";
import { MorningSwitch } from "./morning-switch";
import { MessageEditor } from "./message-editor";
import { SendToMyself } from "./send-to-myself";
import { FollowUpScheduleForm } from "./follow-up-schedule-form";
import { ProblemList } from "./problem-list";
import {
  loadListeningHeatMap,
  type ListeningHeatMap as ListeningHeatMapData,
} from "@/server/services/heat-map";
import { ReceivedWarningText } from "../../received-warning";
import { CampaignReportPanel } from "./campaign-report-panel";

interface ReviewItem {
  recipient: CampaignRecipientView;
  /** The body exactly as it will be delivered, with the listening token masked. */
  preview: string | null;
  problem: RenderProblem | null;
}

/** Where people listened, for each track of a release that somebody played. */
async function loadReleaseHeatMaps(
  workspaceId: string,
  campaignId: string,
  report: CampaignReport,
): Promise<Map<string, ListeningHeatMapData>> {
  const played = (report.releaseTracks ?? []).filter((track) =>
    report.messages.some((message) => (message.tracks.get(track.id)?.plays ?? 0) > 0),
  );
  const maps = await Promise.all(
    played.map(
      async ({ id }) => [id, await loadListeningHeatMap(workspaceId, id, campaignId)] as const,
    ),
  );
  return new Map(maps.flatMap(([id, map]) => (map === null ? [] : [[id, map] as const])));
}

async function ReviewStep({ params, searchParams }: PageProps<"/campaigns/[campaignId]/review">) {
  const [{ campaignId }, query, { user, membership }, t] = await Promise.all([
    params,
    searchParams,
    requireMember(),
    getTranslations("campaigns.review"),
  ]);
  if (!z.uuid().safeParse(campaignId).success) notFound();
  const workspaceId = membership.workspaceId;
  const [campaign, recipients, report, received] = await Promise.all([
    getCampaign(workspaceId, campaignId),
    listCampaignRecipients(workspaceId, campaignId),
    getCampaignReport(workspaceId, campaignId),
    listReceivedTrack(workspaceId, campaignId),
  ]);
  const rerunNotice = parseRerunNotice(query);
  if (!campaign || !report) notFound();
  // A paused or missing mail account sends nothing, so no time is promised.
  const deliveryTimes =
    campaign.channelAccountId !== null && campaign.accountStatus === "active"
      ? await estimateDeliveryTimes({
          workspaceId,
          channelAccountId: campaign.channelAccountId,
          deliverInMorning: campaign.deliverInMorning,
          recipients,
        })
      : new Map<string, Date>();
  const heatMap =
    campaign.trackId === null
      ? null
      : await loadListeningHeatMap(workspaceId, campaign.trackId, campaignId);
  const releaseHeatMaps = await loadReleaseHeatMaps(workspaceId, campaignId, report);

  const appUrl = env().APP_URL;
  const inboxCheckSettings: InboxCheckSettings = {
    sender: {
      fromEmail: campaign.accountFromEmail ?? "",
      provider: detectProvider(campaign.accountFromEmail ?? "") ?? "custom",
      dailyCap: campaign.accountPace?.dailyCap ?? 50,
      paceMinSeconds: campaign.accountPace?.minSeconds ?? 30,
      newlyConnected: campaign.accountNewlyConnected,
    },
    appUrl,
    listUnsubscribeHeader: campaign.accountListUnsubscribeHeader ?? false,
    optOutLine: campaign.optOutLine,
    campaignMessageCount: recipients.filter(
      (recipient) => recipient.kind === "initial" && recipient.channel === "email",
    ).length,
  };
  const previewSettings = {
    appUrl,
    optOutLine: campaign.optOutLine,
    mailingAddress: campaign.mailingAddress,
  };
  const items: ReviewItem[] = await Promise.all(
    recipients.map(async (recipient) => {
      if (recipient.body === null) {
        const problem =
          recipient.state === "draft"
            ? await renderProblemFor(workspaceId, recipient.messageId)
            : null;
        return { recipient, preview: null, problem };
      }
      return {
        recipient,
        preview: previewStoredBody(recipient.body, recipient.channel, previewSettings),
        problem: null,
      };
    }),
  );
  // Follow-ups are approved one by one, never with "Approve all": each one
  // goes to someone who has not answered yet, so the artist decides on each.
  const ready = items.filter(
    (item) =>
      item.recipient.kind === "initial" &&
      item.recipient.state === "draft" &&
      item.preview !== null &&
      item.recipient.notContactable === null &&
      !item.recipient.addressBounced &&
      (item.recipient.channel !== "email" ||
        (item.recipient.subject !== null && item.recipient.toAddress !== null)),
  );

  if (recipients.length === 0) {
    return (
      <p className="text-muted-foreground">
        {t("noRecipients")}{" "}
        <Link href={`/campaigns/${campaignId}/recipients`} className="underline">
          {t("addRecipients")}
        </Link>
      </p>
    );
  }
  if (
    campaign.subjectTemplate === null &&
    recipients.every((recipient) => recipient.kind === "initial")
  ) {
    return (
      <p className="text-muted-foreground">
        {t("noMessage")}{" "}
        <Link href={`/campaigns/${campaignId}/message`} className="underline">
          {t("writeMessage")}
        </Link>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {rerunNotice ? <RerunNoticeBox notice={rerunNotice} /> : null}
      {/* The sample campaign is finished and fictional: nothing to approve or send. */}
      {campaign.isSample ? null : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 pixel-box border p-4">
            <div className="flex max-w-2xl flex-col gap-3">
              <p className="text-sm text-muted-foreground">{t("intro")}</p>
              {/* Without a time zone there is no morning to aim for. */}
              {recipients.some(
                (recipient) => recipient.channel === "email" && isKnownTimeZone(recipient.timeZone),
              ) ? (
                <MorningSwitch
                  checked={campaign.deliverInMorning}
                  action={setDeliverInMorningAction.bind(null, campaignId)}
                />
              ) : null}
            </div>
            {/* Only the messages shown on this page are approved, never drafts
            added in another tab since it was loaded. */}
            <form action={approveMessagesAction.bind(null, campaignId)}>
              {ready.map((item) => (
                <input
                  key={item.recipient.messageId}
                  type="hidden"
                  name="messageId"
                  value={item.recipient.messageId}
                />
              ))}
              <Button type="submit" disabled={ready.length === 0}>
                {t("approveAll", { count: ready.length })}
              </Button>
            </form>
          </div>
          <SendingStatus campaign={campaign} recipients={recipients} />
          <SendByHandStatus
            campaignId={campaignId}
            waiting={recipients.filter((recipient) => recipient.state === "awaiting_manual").length}
          />
        </>
      )}
      <CampaignReportPanel
        campaignId={campaignId}
        messages={report.messages}
        heatMap={heatMap}
        trackTitle={report.trackTitle}
        releaseTracks={report.releaseTracks}
        releaseHeatMaps={releaseHeatMaps}
      />
      {/* The worker sends in the background: keep the page current until it is done. */}
      <AutoRefresh
        active={recipients.some(
          (recipient) =>
            recipient.state === "approved" ||
            recipient.state === "queued" ||
            recipient.state === "sending",
        )}
      />
      <ol className="flex flex-col gap-4">
        {items.map((item) => (
          <li key={item.recipient.messageId}>
            <MessageCard
              item={item}
              received={
                item.recipient.contactId ? (received.get(item.recipient.contactId) ?? null) : null
              }
              campaignId={campaignId}
              timeZone={campaign.timeZone}
              deliveryAt={deliveryTimes.get(item.recipient.messageId) ?? null}
              deliverInMorning={campaign.deliverInMorning}
              template={{
                subject: normalizeLineBreaks(campaign.subjectTemplate ?? ""),
                body: normalizeLineBreaks(campaign.bodyTemplate),
              }}
              inboxCheckSettings={inboxCheckSettings}
              soundcloudLink={campaign.trackHasSoundCloudLink}
              isRelease={campaign.releaseId !== null}
              ownAddress={user.email}
              readOnly={campaign.isSample}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

async function MessageCard({
  item,
  received,
  campaignId,
  timeZone,
  deliveryAt,
  deliverInMorning,
  template,
  inboxCheckSettings,
  soundcloudLink,
  isRelease,
  ownAddress,
  readOnly,
}: {
  item: ReviewItem;
  /** What this contact already got of the track, shown as a warning on a draft. */
  received: ReceivedWarning | null;
  campaignId: string;
  timeZone: string;
  /** About when the email goes out (or would, if approved now); null when nothing is planned. */
  deliveryAt: Date | null;
  deliverInMorning: boolean;
  /** The shared message, as the editor's start for a draft that has no text. */
  template: { subject: string; body: string };
  inboxCheckSettings: InboxCheckSettings;
  soundcloudLink: boolean;
  isRelease: boolean;
  /** The signed-in artist's address, where "Send this message to myself" goes. */
  ownAddress: string;
  /** Sample data: shown as it is, with nothing to send, test or schedule. */
  readOnly: boolean;
}) {
  const [t, tStates, tChannels, format] = await Promise.all([
    getTranslations("campaigns.review"),
    getTranslations("campaigns.states"),
    getTranslations("sent.channels"),
    getFormatter(),
  ]);
  const { recipient, preview, problem } = item;
  const headingId = `message-${recipient.messageId}`;
  const isDraft = recipient.state === "draft";
  // "UTC" is the column's default, not a choice: then the device's zone is used.
  const artistTimeZone = timeZone !== "UTC" && isKnownTimeZone(timeZone) ? timeZone : null;
  // Older messages no longer get a follow-up draft, so there is nothing to schedule.
  const followUpsSentAfter = followUpSentAfter(new Date());

  return (
    <article
      id={recipient.messageId}
      aria-labelledby={headingId}
      className="flex flex-col gap-3 pixel-box border p-4"
    >
      <header className="flex flex-wrap items-center gap-3">
        <h2 id={headingId} className="font-medium">
          {recipient.name || t("erased")}
          <span className="sr-only"> · {tChannels(recipient.channel)}</span>
        </h2>
        <Badge variant="outline" aria-hidden>
          {tChannels(recipient.channel)}
        </Badge>
        {recipient.kind === "follow_up" ? (
          <Badge variant="secondary">{t("followUp.title")}</Badge>
        ) : null}
        {recipient.toAddress ? (
          <span className="text-sm text-muted-foreground">{recipient.toAddress}</span>
        ) : null}
        <Badge variant={recipient.state === "failed" ? "destructive" : "secondary"}>
          {tStates(recipient.state)}
        </Badge>
        {recipient.bounce ? <BounceBadge /> : null}
        {recipient.reply ? <Badge variant="success">{tStates("replied")}</Badge> : null}
        {recipient.state === "sent" && recipient.notContactable === "opted_out" ? (
          <Badge variant="destructive">{t("optedOutBadge")}</Badge>
        ) : null}
        {recipient.sentAt ? (
          <span className="text-sm text-muted-foreground">
            {t("sentAt", {
              date: format.dateTime(recipient.sentAt, { dateStyle: "medium", timeStyle: "short" }),
            })}
          </span>
        ) : null}
      </header>

      {recipient.reply ? (
        <div className="flex flex-col gap-1 border-s-2 border-success ps-3">
          <p className="font-pixel text-sm text-success">
            {t(recipient.reply.source === "manual" ? "repliedByHand" : "replied", {
              date: format.dateTime(recipient.reply.receivedAt, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </p>
          {recipient.reply.snippet ? (
            <blockquote className="text-sm text-muted-foreground">
              “{recipient.reply.snippet}”
            </blockquote>
          ) : null}
        </div>
      ) : null}
      {recipient.bounce ? (
        <BounceReasonText reason={recipient.bounce.reason} contactId={recipient.contactId} />
      ) : null}
      {recipient.addressBounced && isDraft ? (
        <p className="text-sm text-destructive">{t("addressBounced")}</p>
      ) : null}
      {recipient.notContactable && (isDraft || recipient.state === "approved") ? (
        <p className="text-sm text-destructive">
          {t(`notContactable.${recipient.notContactable}`)}
        </p>
      ) : null}
      {isDraft && received ? (
        <p className="text-sm font-medium text-signal">
          <ReceivedWarningText received={received} />
        </p>
      ) : null}
      {deliveryAt &&
      (recipient.state === "queued" ||
        (isDraft &&
          preview !== null &&
          recipient.notContactable === null &&
          !recipient.addressBounced)) ? (
        <DeliveryTime
          at={deliveryAt}
          draft={isDraft}
          artistTimeZone={artistTimeZone}
          serverText={format.dateTime(deliveryAt, {
            weekday: "short",
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            timeZoneName: "short",
            timeZone: artistTimeZone ?? "UTC",
          })}
          theirs={
            isKnownTimeZone(recipient.timeZone)
              ? format.dateTime(deliveryAt, {
                  weekday: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: recipient.timeZone,
                })
              : null
          }
          mentionMissingZone={deliverInMorning && !isKnownTimeZone(recipient.timeZone)}
        />
      ) : null}
      {problem ? <ProblemList problem={problem} /> : null}
      {recipient.errorCode && recipient.state !== "sent" && !recipient.bounce ? (
        <p className="text-sm text-destructive">
          <FailureText code={recipient.errorCode} />
        </p>
      ) : null}

      {preview !== null ? (
        <div className="flex flex-col gap-2 rounded-md bg-muted/40 p-3">
          {recipient.subject !== null ? (
            <p className="text-sm">
              <span className="text-muted-foreground">{t("subject")} </span>
              <span className="font-medium">{recipient.subject}</span>
            </p>
          ) : null}
          <pre className="font-sans text-sm whitespace-pre-wrap">{preview}</pre>
        </div>
      ) : null}
      {!readOnly &&
      !isDraft &&
      recipient.channel === "email" &&
      recipient.subject !== null &&
      recipient.body !== null ? (
        <InboxCheckPanel
          subject={recipient.subject}
          body={recipient.body}
          template={inboxCheckTemplate(recipient, template)}
          settings={inboxCheckSettings}
          recipientName={recipient.name}
          readOnly
        />
      ) : null}
      {!readOnly &&
      recipient.channel === "email" &&
      recipient.body !== null &&
      recipient.state !== "cancelled" ? (
        <SendToMyself messageId={recipient.messageId} ownAddress={ownAddress} />
      ) : null}

      {!readOnly &&
      recipient.kind === "initial" &&
      recipient.state === "sent" &&
      recipient.sentAt !== null &&
      recipient.sentAt >= followUpsSentAfter &&
      recipient.firstViewedAt === null &&
      recipient.reply === null &&
      !recipient.followUpExists &&
      recipient.notContactable === null ? (
        <FollowUpScheduleForm
          action={saveFollowUpScheduleAction.bind(null, recipient.messageId)}
          sentAt={recipient.sentAt}
          scheduledAt={recipient.followUpAt}
          timeZone={timeZone}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {isDraft &&
        preview !== null &&
        recipient.notContactable === null &&
        !recipient.addressBounced ? (
          <form action={approveMessagesAction.bind(null, campaignId)}>
            <input type="hidden" name="messageId" value={recipient.messageId} />
            <Button
              type="submit"
              size="sm"
              aria-label={t("approveNamed", { name: recipient.name })}
            >
              {t("approve")}
            </Button>
          </form>
        ) : null}
        {recipient.state === "awaiting_manual" ? (
          <Link
            href={`/sent/queue?campaign=${campaignId}`}
            className={buttonVariants({ size: "sm" })}
          >
            {t("sendByHand")}
          </Link>
        ) : null}
        {recipient.state === "approved" ||
        recipient.state === "queued" ||
        recipient.state === "awaiting_manual" ? (
          <form action={cancelMessageAction.bind(null, recipient.messageId)}>
            <Button type="submit" variant="outline" size="sm">
              {t("cancel")}
            </Button>
          </form>
        ) : null}
        {!readOnly && recipient.state === "sent" && recipient.reply === null ? (
          <form action={markRepliedAction.bind(null, recipient.messageId)}>
            <Button
              type="submit"
              variant="outline"
              size="sm"
              aria-label={t("markRepliedNamed", { name: recipient.name })}
            >
              {t("markReplied")}
            </Button>
          </form>
        ) : null}
        {recipient.state === "failed" && recipient.errorCode === "delivery_unknown" ? (
          <form action={markMessageSentAction.bind(null, recipient.messageId)}>
            <Button
              type="submit"
              size="sm"
              aria-label={t("markSentNamed", { name: recipient.name })}
            >
              {t("markSent")}
            </Button>
          </form>
        ) : null}
        {recipient.state === "failed" || recipient.state === "cancelled" ? (
          <form action={reopenMessageAction.bind(null, recipient.messageId)}>
            <Button type="submit" variant="outline" size="sm">
              {t("reopen")}
            </Button>
          </form>
        ) : null}
        {isDraft && recipient.kind === "initial" ? (
          <form action={resetMessageTextAction.bind(null, recipient.messageId)}>
            <Button type="submit" variant="ghost" size="sm">
              {t("reset")}
            </Button>
          </form>
        ) : null}
      </div>

      {isDraft ? (
        <MessageEditor
          // Remounts with the stored text after a save or a reset elsewhere.
          key={`${recipient.subject ?? ""}\n${recipient.body ?? ""}`}
          action={saveMessageTextAction.bind(null, recipient.messageId)}
          template={template}
          checkOwnText={recipient.kind === "follow_up"}
          settings={inboxCheckSettings}
          recipientName={recipient.name}
          subjectEnabled={recipient.channel === "email"}
          showInboxCheck={recipient.channel === "email"}
          soundcloudLink={soundcloudLink}
          isRelease={isRelease}
          initial={
            recipient.body === null
              ? template
              : { subject: recipient.subject ?? "", body: recipient.body }
          }
        />
      ) : null}
    </article>
  );
}

/** Shown on the review step of a campaign that "Copy" just made. */
async function RerunNoticeBox({ notice }: { notice: RerunNotice }) {
  const t = await getTranslations("campaigns.runAgain");
  const skipped = RERUN_SKIP_REASONS.filter((reason) => notice.skipped[reason] > 0);
  return (
    <Alert role="status" className="border-2 border-signal">
      <AlertTitle className="font-pixel text-base">{t("notice.title")}</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        <span>{t("notice.copied", { count: notice.copied })}</span>
        {skipped.map((reason) => (
          <span key={reason}>{t(`skipped.${reason}`, { count: notice.skipped[reason] })}</span>
        ))}
      </AlertDescription>
    </Alert>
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
  "unexpected",
] satisfies DeliveryFailureCode[]);
const OWN_FAILURES = new Set([
  "address_bounced",
  "delivery_unknown",
  "link_revoked",
  "link_expired",
  "follow_up_not_needed",
  "credentials_unreadable",
]);

/** A stored error code in words; codes from older versions fall back to the generic line. */
async function FailureText({ code }: { code: string }) {
  const [t, tResults] = await Promise.all([
    getTranslations("campaigns.review.failure"),
    getTranslations("emailAccount.results"),
  ]);
  if (OWN_FAILURES.has(code)) {
    return t(
      code as
        | "address_bounced"
        | "delivery_unknown"
        | "link_revoked"
        | "link_expired"
        | "follow_up_not_needed"
        | "credentials_unreadable",
    );
  }
  const reason = DELIVERY_FAILURES.has(code)
    ? tResults(code as DeliveryFailureCode)
    : tResults("unexpected");
  return t("generic", { reason });
}

/** Progress of the paced sending, and why it stopped when it did. */
async function SendingStatus({
  campaign,
  recipients,
}: {
  campaign: CampaignDetails;
  recipients: readonly CampaignRecipientView[];
}) {
  const t = await getTranslations("campaigns.review.sending");
  // SoundCloud and Trackstack messages are sent by hand (SendByHandStatus).
  const emails = recipients.filter((recipient) => recipient.channel === "email");
  const waiting = emails.filter(
    (recipient) => recipient.state === "queued" || recipient.state === "sending",
  ).length;
  const sent = emails.filter((recipient) => recipient.state === "sent").length;
  if (waiting === 0 && sent === 0) return null;
  const now = new Date();
  const forMorning = emails.filter(
    (recipient) =>
      recipient.state === "queued" && recipient.sendAfter !== null && recipient.sendAfter > now,
  ).length;
  const paused = campaign.accountStatus === "error";
  return (
    <section
      aria-labelledby="sending-heading"
      className="flex flex-col gap-3 pixel-box border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="sending-heading" className="font-pixel text-xl">
          {t("heading")}
        </h2>
        {waiting > 0 && !paused ? <PixelEqualizer className="text-success" /> : null}
      </div>
      <p role="status" className="font-pixel text-success">
        {t("progress", { sent, waiting })}
      </p>
      {forMorning > 0 ? (
        <p className="text-sm text-muted-foreground">{t("morning", { count: forMorning })}</p>
      ) : null}
      {campaign.channelAccountId === null ? (
        <p className="text-sm text-destructive">{t("noAccount")}</p>
      ) : paused ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>
              {t("paused", { reason: await accountProblem(campaign.accountLastError) })}{" "}
              {t("pausedFix")}
            </span>
            <Link href="/settings/email" className={buttonVariants({ size: "sm" })}>
              {t("fixSettings")}
            </Link>
          </AlertDescription>
        </Alert>
      ) : waiting > 0 && campaign.accountPace ? (
        <p className="text-sm text-muted-foreground">
          {t("pace", {
            min: campaign.accountPace.minSeconds,
            max: campaign.accountPace.maxSeconds,
            cap: campaign.accountPace.dailyCap,
            email: campaign.accountFromEmail ?? "",
          })}
        </p>
      ) : null}
    </section>
  );
}

/** Approved SoundCloud and Trackstack messages that wait for the artist. */
async function SendByHandStatus({ campaignId, waiting }: { campaignId: string; waiting: number }) {
  if (waiting === 0) return null;
  const t = await getTranslations("campaigns.review.assisted");
  return (
    <section
      aria-labelledby="send-by-hand-heading"
      className="flex flex-wrap items-center justify-between gap-3 pixel-box border border-signal bg-card p-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id="send-by-hand-heading" className="font-pixel text-xl">
          {t("heading")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("waiting", { count: waiting })}</p>
      </div>
      <Link href={`/sent/queue?campaign=${campaignId}`} className={buttonVariants()}>
        {t("open")}
      </Link>
    </section>
  );
}

async function accountProblem(code: string | null): Promise<string> {
  const [t, tResults] = await Promise.all([
    getTranslations("campaigns.review.failure"),
    getTranslations("emailAccount.results"),
  ]);
  if (code === "credentials_unreadable") return t("credentials_unreadable");
  return tResults(
    code && DELIVERY_FAILURES.has(code) ? (code as DeliveryFailureCode) : "unexpected",
  );
}

export default async function ReviewPage({
  params,
  searchParams,
}: PageProps<"/campaigns/[campaignId]/review">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<p className="text-muted-foreground">{t("loading")}</p>}>
      <ReviewStep params={params} searchParams={searchParams} />
    </Suspense>
  );
}
