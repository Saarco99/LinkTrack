import { z } from "zod";
import { Suspense, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Button } from "@/components/ui/button";
import { AutoRefresh } from "@/components/auto-refresh";
import { BounceReasonText } from "@/components/bounce-notice";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { env } from "@/lib/env";
import { catalogLinesFor } from "@/server/services/catalog";
import { emailButtonsFor, emailButtonsGoOut } from "@/server/services/email-buttons";
import type { EmailButton } from "@/server/domain/email-buttons";
import {
  catalogPageUrl,
  deriveFirstName,
  LISTEN_LINK_MASK,
  listenPageUrl,
} from "@/server/domain/merge-fields";
import { cn } from "@/lib/utils";
import type { DeliveryFailureCode } from "@/server/channels/types";
import { requireMember } from "@/server/auth/session";
import { inboxCheckTemplate } from "@/server/domain/deliverability";
import { detectProvider } from "@/server/domain/email-providers";
import {
  parseRerunNotice,
  RERUN_SKIP_REASONS,
  type RerunNotice,
} from "@/server/domain/campaign-rerun";
import {
  approvalSummary,
  cancelReason,
  canApprove,
  inApproveAll,
  needsAttention,
  type CancelReason,
  type ReviewMessage,
} from "@/server/domain/campaign-review";
import { parseStepNotice } from "@/server/domain/campaign-steps";
import { NOTHING_TO_PLAY } from "@/server/domain/message-state";
import { mayStillSayUnreleased, thanksMayGo } from "@/server/domain/release-day";
import type { ReceivedWarning } from "@/server/domain/campaigns";
import { followUpSentAfter } from "@/server/domain/follow-ups";
import { isKnownTimeZone } from "@/server/domain/morning-delivery";
import { delayText } from "@/server/domain/send-delay";
import { normalizeLineBreaks } from "@/server/domain/message-compose";
import {
  ASSISTED_CHANNELS,
  type AssistedChannel,
  goesByHand,
  INSTAGRAM_MESSAGE_LIMIT,
  tooLongForChannel,
} from "@/server/domain/assisted-queue";
import { previewStoredBody } from "@/server/domain/message-preview";
import {
  InboxCheckPanel,
  type InboxCheckSettings,
} from "@/components/deliverability/inbox-check-panel";
import { ByHandLine } from "@/components/by-hand-line";
import { PageLoading } from "@/components/pixel/page-loading";
import { GMAIL_DISCONNECTED } from "@/server/repositories/channel-accounts";
import { getCampaignReport, type CampaignReport } from "@/server/repositories/campaign-report";
import { listOfCampaign, listPresets } from "@/server/repositories/campaign-presets";
import {
  type CampaignDetails,
  getCampaign,
  listCampaignRecipients,
  listReceivedTrack,
  listRenderProblems,
  type CampaignRecipientView,
  type RenderProblem,
} from "@/server/repositories/campaigns";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { listPageVersions } from "@/server/repositories/page-versions";
import { getTrack } from "@/server/repositories/tracks";
import { formatDuration } from "@/server/domain/track-length";
import { shownLook } from "@/server/services/listening-look";
import { shownWords } from "@/server/services/shown-words";
import { hasBenefit } from "@/server/services/plans";
import { listSilentTracks } from "@/server/repositories/releases";
import {
  approveAllAction,
  approveMessagesAction,
  cancelMessageAction,
  choosePageAction,
  markMessageSentAction,
  markRepliedAction,
  reopenMessageAction,
  resetMessageTextAction,
  saveFollowUpScheduleAction,
  saveMessageTextAction,
  sendMessageToSelfAction,
  setDeliverInMorningAction,
  setSendDelayAction,
} from "../../actions";
import { estimateDeliveryTimes } from "@/server/services/delivery-times";
import { DeliveryTime } from "./delivery-time";
import { MorningSwitch } from "./morning-switch";
import { MessageEditor } from "./message-editor";
import { CampaignPagesProvider, PersonPage, type CampaignPages } from "./person-page";
import { SendLater, type LaterPerson } from "./send-later";
import { SendToMyself } from "./send-to-myself";
import { FollowUpScheduleForm } from "./follow-up-schedule-form";
import { ApproveBar, ApproveOne } from "./approve";
import { ResultBadge } from "../result-badge";
import { ProblemLines } from "./problem-list";
import { ReviewList, type ReviewRow } from "./review-list";
import { UnsavedEditsProvider } from "./unsaved-edits";
import {
  loadListeningHeatMap,
  type ListeningHeatMap as ListeningHeatMapData,
} from "@/server/services/heat-map";
import { ReceivedWarningText } from "../../received-warning";
import { NothingToPlay } from "../../nothing-to-play";
import { StepBar, stepButtonClass } from "../../step-bar";
import { StepNoticeBox } from "../../step-notice";
import { MessagePaper } from "../message-paper";
import { CampaignReportPanel } from "./campaign-report-panel";

interface ReviewItem {
  recipient: CampaignRecipientView;
  /** The body exactly as it will be delivered, with the listening token masked. */
  preview: string | null;
  problem: RenderProblem | null;
  /** They already got this track or release: worth a look before approving. */
  received: ReceivedWarning | null;
  /** The links the email will show as buttons (Pro); null when it goes out as plain text. */
  buttons: EmailButton[] | null;
  /** The track is out by now, and the message may still say that it is not. */
  outdated: boolean;
}

// A message in these states has not gone out yet, so today's settings decide its look.
const NOT_SENT_YET: ReadonlySet<CampaignRecipientView["state"]> = new Set([
  "draft",
  "approved",
  "queued",
  "sending",
]);

const APPROVED: ReadonlySet<CampaignRecipientView["state"]> = new Set([
  "approved",
  "queued",
  "sending",
  "sent",
  "awaiting_manual",
]);

/** Its text can still be changed, or the message taken back. */
const WAITS: ReadonlySet<CampaignRecipientView["state"]> = new Set([
  "draft",
  "approved",
  "queued",
  "awaiting_manual",
]);

/** "UTC" is the column's default, not a choice: then the device's zone is used. */
const chosenTimeZone = (timeZone: string) =>
  timeZone !== "UTC" && isKnownTimeZone(timeZone) ? timeZone : null;

/** An email that has not gone out can be sent later. */
function laterPeople(recipients: readonly CampaignRecipientView[], erased: string): LaterPerson[] {
  return recipients
    .filter(
      ({ channel, state, contactId }) =>
        channel === "email" && contactId !== null && (state === "draft" || state === "queued"),
    )
    .map((recipient) => ({
      messageId: recipient.messageId,
      name: recipient.name || erased,
      delayMinutes: recipient.sendDelayMinutes,
      approved: recipient.state === "queued",
      timeZone: isKnownTimeZone(recipient.timeZone) ? recipient.timeZone : null,
    }));
}

function reviewFacts({ recipient, preview, received, outdated }: ReviewItem): ReviewMessage {
  return {
    kind: recipient.kind,
    channel: recipient.channel,
    state: recipient.state,
    subject: recipient.subject,
    toAddress: recipient.toAddress,
    hasText: preview !== null,
    notContactable: recipient.notContactable !== null,
    addressBlocked: recipient.addressBlock !== null,
    addressBounced: recipient.addressBounced,
    bounced: recipient.bounce !== null,
    stopCode: recipient.errorCode,
    alreadyReceived: received !== null,
    outdated,
    tooLong: preview !== null && tooLongForChannel(recipient.channel, preview),
  };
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

/** What "See or change" on a row shows; null while there is no page version to pick. */
async function loadCampaignPages(
  workspaceId: string,
  campaign: CampaignDetails,
): Promise<CampaignPages | null> {
  // A release has one page for everybody, and the sample campaign is finished.
  if (campaign.trackId === null || campaign.isSample) return null;
  const versions = await listPageVersions(workspaceId);
  if (versions.length === 0 || !(await hasBenefit(workspaceId, "pageVersions"))) return null;
  const [normalWords, look, profile, pictureId, track] = await Promise.all([
    shownWords(workspaceId),
    shownLook(workspaceId),
    getArtistProfile(workspaceId),
    getArtistPictureId(workspaceId),
    getTrack(workspaceId, campaign.trackId),
  ]);
  // A track that is out has the "Out now" page, the same for everybody.
  if (!track || track.releasedAt !== null) return null;
  const profileName = profile?.displayName ?? null;
  const artistName = track.artistDisplay ?? profileName;
  return {
    versions,
    normalWords,
    look,
    artist: { name: artistName ?? "", pictureId },
    about: {
      artistName,
      artistBio: profile?.bio ?? null,
      artistLinks: profile?.links ?? {},
      profileName,
      artistPictureId: pictureId,
    },
    track: {
      title: track.title,
      version: track.version,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      genre: track.genre,
    },
    highlight: track.highlightSeconds === null ? null : formatDuration(track.highlightSeconds),
  };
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
  const [campaign, recipients, report, received, silent, presets, problems] = await Promise.all([
    getCampaign(workspaceId, campaignId),
    listCampaignRecipients(workspaceId, campaignId),
    getCampaignReport(workspaceId, campaignId),
    listReceivedTrack(workspaceId, campaignId),
    listSilentTracks(workspaceId, campaignId),
    listPresets(workspaceId),
    listRenderProblems(workspaceId, campaignId),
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
  const [releaseHeatMaps, pages] = await Promise.all([
    loadReleaseHeatMaps(workspaceId, campaignId, report),
    loadCampaignPages(workspaceId, campaign),
  ]);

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
  const catalogLines = await catalogLinesFor(
    workspaceId,
    recipients.flatMap((recipient) => (recipient.contactId ? [recipient.contactId] : [])),
  );
  const catalogOf = ({ contactId }: CampaignRecipientView) => {
    const line = contactId ? catalogLines.get(contactId) : undefined;
    return line === undefined ? null : { line };
  };
  const withButtons = await emailButtonsGoOut(workspaceId);
  const buttonsOf = (recipient: CampaignRecipientView): EmailButton[] | null => {
    if (!withButtons || recipient.channel !== "email" || !NOT_SENT_YET.has(recipient.state)) {
      return null;
    }
    // The same masked addresses as the text, so the buttons replace them.
    return emailButtonsFor(
      listenPageUrl(appUrl, LISTEN_LINK_MASK),
      catalogOf(recipient) === null ? null : catalogPageUrl(appUrl, LISTEN_LINK_MASK),
    );
  };
  const receivedBy = (recipient: CampaignRecipientView) =>
    recipient.contactId ? (received.get(recipient.contactId) ?? null) : null;
  const items: ReviewItem[] = recipients.map((recipient) => {
    if (recipient.body === null) {
      return {
        recipient,
        preview: null,
        problem: problems.get(recipient.messageId) ?? null,
        received: receivedBy(recipient),
        buttons: null,
        outdated: false,
      };
    }
    return {
      recipient,
      preview: previewStoredBody(
        recipient.body,
        recipient.channel,
        previewSettings,
        catalogOf(recipient),
        recipient.kind,
      ),
      problem: null,
      received: receivedBy(recipient),
      buttons: buttonsOf(recipient),
      outdated:
        WAITS.has(recipient.state) &&
        !campaign.isSample &&
        mayStillSayUnreleased({
          ...campaign,
          body: recipient.body,
          approvedAt: recipient.approvedAt,
        }),
    };
  });
  const facts = items.map(reviewFacts);
  const ready = items.filter((_item, index) => facts[index] && inApproveAll(facts[index]));
  const notice = parseStepNotice(query);
  // "It's out" after Not out yet: kept with its edits, approved once the track is out again.
  const waitsForRelease = !thanksMayGo(campaign);
  const mayApprove = !waitsForRelease && silent.length === 0;

  if (recipients.length === 0) {
    return (
      <EmptyReview
        text={t("noRecipients")}
        href={`/campaigns/${campaignId}/recipients`}
        next={t("addRecipients")}
      />
    );
  }
  if (
    campaign.subjectTemplate === null &&
    recipients.every((recipient) => recipient.kind === "initial")
  ) {
    return (
      <EmptyReview
        text={t("noMessage")}
        href={`/campaigns/${campaignId}/message`}
        next={t("writeMessage")}
      />
    );
  }

  const template = {
    subject: normalizeLineBreaks(campaign.subjectTemplate ?? ""),
    body: normalizeLineBreaks(campaign.bodyTemplate),
  };
  // The thank-you is written for one release day; the rest can be sent again and again.
  const worthAPreset =
    campaign.subjectTemplate !== null &&
    !campaign.releaseThanks &&
    facts.some((message) => APPROVED.has(message.state)) &&
    !presets.some(
      (preset) =>
        normalizeLineBreaks(preset.subjectTemplate) === template.subject &&
        normalizeLineBreaks(preset.bodyTemplate) === template.body,
    );
  const presetFrom = worthAPreset
    ? { campaignId, list: await listOfCampaign(workspaceId, campaignId) }
    : null;
  // Someone who is gone or may not be messaged any more is not on the send-by-hand list either.
  const byHand = recipients.filter(
    (recipient) =>
      recipient.state === "awaiting_manual" &&
      recipient.contactId !== null &&
      !recipient.notContactable &&
      !recipient.addressBlock,
  );
  const waitingByHand = byHand.length;
  const [tCampaigns, tChannels, tLater] = await Promise.all([
    getTranslations("campaigns"),
    getTranslations("sent.channels"),
    getTranslations("campaigns.review.later"),
  ]);
  const rows: ReviewRow[] = items.map((item) => {
    const { recipient } = item;
    const message = reviewFacts(item);
    return {
      id: recipient.messageId,
      name: recipient.name || t("erased"),
      channel: tChannels(recipient.channel),
      summary: recipient.subject ?? item.preview?.split("\n", 1)[0] ?? null,
      attention: needsAttention(message),
      badges: (
        <>
          {recipient.kind === "follow_up" ? (
            <Badge variant="outline">{t("followUp.title")}</Badge>
          ) : null}
          <ResultBadge recipient={recipient} />
          {goesByHand(recipient.channel, recipient.state) ? (
            <Badge variant="outline">{tCampaigns("byHand")}</Badge>
          ) : null}
          {recipient.sendDelayMinutes !== null &&
          (recipient.state === "draft" || recipient.state === "queued") ? (
            <Badge variant="outline">
              {tLater("badge", { delay: delayText(recipient.sendDelayMinutes, tLater) })}
            </Badge>
          ) : null}
          {recipient.state === "sent" && recipient.notContactable === "opted_out" ? (
            <Badge variant="destructive">{t("optedOutBadge")}</Badge>
          ) : null}
        </>
      ),
      warnings: needsAttention(message) ? (
        <RowWarnings item={item} />
      ) : cancelReason(message) === "follow_up_not_needed" ? (
        <p className="text-sm text-muted-foreground">{t("failure.follow_up_not_needed")}</p>
      ) : null,
      body: (
        <MessageBody
          item={item}
          approvable={mayApprove && canApprove(message)}
          campaignId={campaignId}
          from={campaign.accountFromName ?? campaign.accountFromEmail ?? ""}
          timeZone={campaign.timeZone}
          deliveryAt={deliveryTimes.get(recipient.messageId) ?? null}
          deliverInMorning={campaign.deliverInMorning}
          template={template}
          inboxCheckSettings={inboxCheckSettings}
          soundcloudLink={campaign.trackHasSoundCloudLink}
          isRelease={campaign.releaseId !== null}
          ownAddress={user.email}
          readOnly={campaign.isSample}
        />
      ),
    };
  });

  return (
    <UnsavedEditsProvider campaignId={campaignId}>
      <div className="flex flex-col gap-6">
        {notice ? <StepNoticeBox campaignId={campaignId} notice={notice} /> : null}
        {rerunNotice ? <RerunNoticeBox notice={rerunNotice} /> : null}
        {/* The sample campaign is finished and fictional: nothing to approve or send. */}
        {campaign.isSample ? null : (
          <>
            {facts.some((message) => message.state === "draft") ? (
              <p className="max-w-2xl text-sm text-muted-foreground">{t("intro")}</p>
            ) : null}
            {waitsForRelease ? (
              <p className="max-w-2xl text-sm font-medium text-signal">{t("waitsForRelease")}</p>
            ) : facts.some((message) => WAITS.has(message.state)) ? (
              <NothingToPlay
                tracks={silent}
                isRelease={campaign.releaseId !== null}
                approved={!facts.some((message) => message.state === "draft")}
              />
            ) : null}
            {/* Without a time zone there is no morning to aim for. */}
            {recipients.some(
              (recipient) => recipient.channel === "email" && isKnownTimeZone(recipient.timeZone),
            ) ? (
              <MorningSwitch
                checked={campaign.deliverInMorning}
                action={setDeliverInMorningAction.bind(null, campaignId)}
              />
            ) : null}
            <SendLater
              people={laterPeople(recipients, t("erased"))}
              action={setSendDelayAction.bind(null, campaignId)}
              artistTimeZone={chosenTimeZone(campaign.timeZone)}
              hasByHand={recipients.some((recipient) => recipient.channel !== "email")}
              morningOn={campaign.deliverInMorning}
            />
            <SendingStatus campaign={campaign} recipients={recipients} />
            <SendByHandStatus
              campaignId={campaignId}
              waiting={waitingByHand}
              channels={ASSISTED_CHANNELS.filter((channel) =>
                byHand.some((recipient) => recipient.channel === channel),
              )}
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
        <CampaignPagesProvider pages={pages}>
          <ReviewList rows={rows} />
        </CampaignPagesProvider>
        {campaign.isSample || !mayApprove ? null : (
          <ApproveBar
            action={approveAllAction.bind(null, campaignId)}
            messageIds={ready.map((item) => item.recipient.messageId)}
            summary={approvalSummary(facts)}
            from={campaign.accountFromEmail ?? ""}
            deliverInMorning={campaign.deliverInMorning}
            later={ready.filter(({ recipient }) => recipient.sendDelayMinutes !== null).length}
            sendingWorks={campaign.accountStatus === "active"}
            queueHref={`/sent/queue?campaign=${campaignId}`}
            waitingByHand={waitingByHand}
            presetFrom={presetFrom}
          />
        )}
      </div>
    </UnsavedEditsProvider>
  );
}

/** Nothing to review yet: the main button leads to the step that comes first. */
function EmptyReview({ text, href, next }: { text: string; href: string; next: string }) {
  return (
    <div className="flex flex-col gap-6">
      <p className="text-muted-foreground">{text}</p>
      <StepBar>
        <Link href={href} className={buttonVariants({ size: "lg", className: stepButtonClass })}>
          {next}
        </Link>
      </StepBar>
    </div>
  );
}

/** Why a message needs attention, in full, so it is clear without opening the row. */
async function RowWarnings({ item }: { item: ReviewItem }) {
  const t = await getTranslations("campaigns.review");
  const { recipient, problem, received } = item;
  const isDraft = recipient.state === "draft";
  return (
    <>
      {problem ? (
        <Warning serious>
          <ProblemLines problem={problem} />
        </Warning>
      ) : null}
      {recipient.notContactable && (isDraft || recipient.state === "approved") ? (
        <Warning serious>{t(`notContactable.${recipient.notContactable}`)}</Warning>
      ) : null}
      {item.outdated ? <Warning>{t(isDraft ? "outdated" : "outdatedWaiting")}</Warning> : null}
      {recipient.addressBlock && isDraft ? (
        <Warning serious>
          <span>{t(`addressBlock.${recipient.addressBlock}`)}</span>
          <AddressBlockHelp recipient={recipient} />
        </Warning>
      ) : null}
      {recipient.addressBounced && isDraft ? (
        <Warning serious>{t("addressBounced")}</Warning>
      ) : null}
      {recipient.errorCode && recipient.state !== "sent" && !recipient.bounce ? (
        <Warning serious>
          <span>
            <FailureText code={recipient.errorCode} />
          </span>
          {recipient.addressBlock ? <AddressBlockHelp recipient={recipient} /> : null}
        </Warning>
      ) : null}
      {recipient.bounce ? (
        <BounceReasonText reason={recipient.bounce.reason} contactId={recipient.contactId} />
      ) : null}
      {isDraft && received ? (
        <Warning>
          <ReceivedWarningText received={received} />
        </Warning>
      ) : null}
      {isDraft && item.preview !== null && tooLongForChannel(recipient.channel, item.preview) ? (
        <Warning>{t("tooLongForInstagram", { limit: INSTAGRAM_MESSAGE_LIMIT })}</Warning>
      ) : null}
    </>
  );
}

/** The way out: a message keeps the address it was written for, so it is added again. */
async function AddressBlockHelp({ recipient }: { recipient: CampaignRecipientView }) {
  // Only while the Recipients step offers Remove: never once a message may have gone out.
  if (!recipient.removable || recipient.contactId === null) return null;
  const t = await getTranslations("campaigns.review.addressBlock");
  return <span>{t("help", { name: recipient.name })}</span>;
}

function Warning({ serious = false, children }: { serious?: boolean; children: ReactNode }) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 text-sm",
        serious ? "text-destructive" : "font-medium text-signal",
      )}
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="flex flex-col">{children}</span>
    </p>
  );
}

/** One message as it will arrive, with everything the artist can do with it. */
async function MessageBody({
  item,
  approvable,
  campaignId,
  from,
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
  approvable: boolean;
  campaignId: string;
  /** The name the message comes from. */
  from: string;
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
  const [t, format] = await Promise.all([getTranslations("campaigns.review"), getFormatter()]);
  const { recipient, preview, problem } = item;
  const name = recipient.name || t("erased");
  const isDraft = recipient.state === "draft";
  const artistTimeZone = chosenTimeZone(timeZone);
  // Older messages no longer get a follow-up draft, so there is nothing to schedule.
  const followUpsSentAfter = followUpSentAfter(new Date());

  return (
    <>
      {recipient.toAddress || recipient.sentAt ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm break-all text-muted-foreground">
          {recipient.toAddress ? <span>{recipient.toAddress}</span> : null}
          {recipient.sentAt ? (
            <span>
              {t("sentAt", {
                date: format.dateTime(recipient.sentAt, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              })}
            </span>
          ) : null}
        </p>
      ) : null}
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
      {deliveryAt && (recipient.state === "queued" || approvable) ? (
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
          mentionMissingZone={
            deliverInMorning &&
            recipient.sendDelayMinutes === null &&
            !isKnownTimeZone(recipient.timeZone)
          }
        />
      ) : null}

      {recipient.kind === "initial" &&
      recipient.contactId !== null &&
      recipient.state !== "cancelled" ? (
        <PersonPage
          name={name}
          firstName={deriveFirstName(recipient)}
          role={recipient.role}
          choice={recipient.pageChoice}
          action={choosePageAction.bind(null, recipient.recipientId)}
        />
      ) : null}
      {preview !== null ? (
        <MessagePaper
          channel={recipient.channel}
          subject={recipient.subject}
          from={from}
          to={name}
          body={preview}
          buttons={item.buttons}
        />
      ) : problem ? (
        <p className="border-2 border-dashed border-border p-4 text-sm">{t("problemHint")}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {approvable ? (
          <ApproveOne
            action={approveMessagesAction.bind(null, campaignId)}
            messageId={recipient.messageId}
            name={name}
            byHand={goesByHand(recipient.channel, recipient.state)}
          />
        ) : null}
        {readOnly ? null : (
          <SendLater
            one
            people={laterPeople([recipient], name)}
            action={setSendDelayAction.bind(null, campaignId)}
            artistTimeZone={artistTimeZone}
            morningOn={deliverInMorning}
          />
        )}
        {recipient.state === "awaiting_manual" ? (
          <Link
            href={`/sent/queue?campaign=${campaignId}`}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("sendByHand")}
          </Link>
        ) : null}
        {recipient.state === "approved" ||
        recipient.state === "queued" ||
        recipient.state === "awaiting_manual" ? (
          <form action={cancelMessageAction.bind(null, recipient.messageId)}>
            <Button type="submit" variant="outline">
              {t("cancel")}
            </Button>
          </form>
        ) : null}
        {!readOnly && recipient.state === "sent" && recipient.reply === null ? (
          <form action={markRepliedAction.bind(null, recipient.messageId)}>
            <Button
              type="submit"
              variant="outline"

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

              aria-label={t("markSentNamed", { name: recipient.name })}
            >
              {t("markSent")}
            </Button>
          </form>
        ) : null}
        {recipient.state === "failed" || recipient.state === "cancelled" ? (
          <form action={reopenMessageAction.bind(null, recipient.messageId)}>
            <Button type="submit" variant="outline">
              {t("reopen")}
            </Button>
          </form>
        ) : null}
        {isDraft && recipient.kind === "initial" ? (
          <form action={resetMessageTextAction.bind(null, recipient.messageId)}>
            <Button type="submit" variant="ghost">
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
          messageId={recipient.messageId}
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
              : {
                  subject: recipient.subject ?? "",
                  body: normalizeLineBreaks(recipient.body),
                }
          }
        />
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
          folded
        />
      ) : null}
      {!readOnly &&
      recipient.channel === "email" &&
      recipient.body !== null &&
      recipient.state !== "cancelled" ? (
        <SendToMyself
          action={sendMessageToSelfAction.bind(null, recipient.messageId)}
          ownAddress={ownAddress}
        />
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
          name={name}
          sentAt={recipient.sentAt}
          scheduledAt={recipient.followUpAt}
          timeZone={timeZone}
        />
      ) : null}
    </>
  );
}

/** Shown on the review step of a campaign that "Use again" just made. */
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
  "access_revoked",
  "rate_limited",
  "unexpected",
] satisfies DeliveryFailureCode[]);
const OWN_FAILURES = new Set([
  "opted_out",
  "do_not_contact",
  "contact_erased",
  "contact_merged",
  "address_opted_out",
  "address_do_not_contact",
  "address_bounced",
  "delivery_unknown",
  "link_revoked",
  "link_expired",
  "follow_up_not_needed",
  "credentials_unreadable",
  NOTHING_TO_PLAY,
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
        | CancelReason
        | "delivery_unknown"
        | "link_revoked"
        | "link_expired"
        | "credentials_unreadable"
        | typeof NOTHING_TO_PLAY,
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
  // SoundCloud, Trackstack, Instagram and WhatsApp messages are sent by hand (SendByHandStatus).
  const emails = recipients.filter((recipient) => recipient.channel === "email");
  const waiting = emails.filter(
    (recipient) => recipient.state === "queued" || recipient.state === "sending",
  ).length;
  const sent = emails.filter((recipient) => recipient.state === "sent").length;
  if (waiting === 0 && sent === 0) return null;
  const now = new Date();
  const held = emails.filter(
    (recipient) =>
      recipient.state === "queued" && recipient.sendAfter !== null && recipient.sendAfter > now,
  );
  const later = held.filter((recipient) => recipient.sendDelayMinutes !== null).length;
  const forMorning = held.length - later;
  // "paused" is a Gmail the artist disconnected: emails wait there too.
  const paused = campaign.accountStatus === "error" || campaign.accountStatus === "paused";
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
      {later > 0 ? (
        <p className="text-sm text-muted-foreground">{t("later", { count: later })}</p>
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
          })}{" "}
          <Link href="/settings/email" className="underline underline-offset-4">
            {t("changeLimit")}
          </Link>
        </p>
      ) : null}
    </section>
  );
}

/**
 * Approved messages that wait for the artist. The bar below has the main
 * button to the list, so this one stays quiet.
 */
async function SendByHandStatus({
  campaignId,
  waiting,
  channels,
}: {
  campaignId: string;
  waiting: number;
  channels: readonly AssistedChannel[];
}) {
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
        <p className="text-sm text-muted-foreground">
          <ByHandLine count={waiting} channels={channels} />
        </p>
      </div>
      <Link
        href={`/sent/queue?campaign=${campaignId}`}
        className={buttonVariants({ variant: "outline" })}
      >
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
  if (code === GMAIL_DISCONNECTED) return t("gmail_disconnected");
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
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <ReviewStep params={params} searchParams={searchParams} />
    </Suspense>
  );
}
