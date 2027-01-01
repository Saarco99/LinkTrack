"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { fieldErrorsOf, readForm, type FormState } from "@/lib/form";
import { requireMember } from "@/server/auth/session";
import { wordsPrint } from "@/server/crypto/message-words";
import { parseKnownMessages } from "@/server/domain/message-compose";
import { recordManualReply } from "@/server/repositories/replies";
import { MAX_PICKS } from "@/server/domain/campaign-recipients";
import {
  approvalListSchema,
  sendDelaySchema,
  shownListSchema,
} from "@/server/domain/campaign-review";
import { pageChoiceSchema, type PageChoice } from "@/server/domain/page-versions";
import { choosePage } from "@/server/services/page-versions";
import {
  CAMPAIGN_FIELDS,
  campaignSettingsSchema,
  campaignTemplateSchema,
  readChannelTexts,
  messageTextSchema,
  recipientAccessSchema,
  recipientPickSchema,
} from "@/server/domain/campaigns";
import {
  addRecipientChannels,
  approveShownMessages,
  cancelMessage,
  createCampaign,
  listTrackChoices,
  removeRecipient,
  markMessageSent,
  reopenMessage,
  rewriteSharedDrafts,
  resetMessageText,
  saveCampaignTemplate,
  saveMessageText,
  setSendDelay,
  updateRecipientAccess,
  type ShownMessage,
} from "@/server/repositories/campaigns";
import { draftCampaignFromPreset, getPreset } from "@/server/repositories/campaign-presets";
import { subjectName } from "@/server/repositories/campaign-subject";
import { setFollowUpSchedule } from "@/server/repositories/follow-ups";
import { isSampleCampaign, isSampleMessage } from "@/server/repositories/sample-data";
import { previewCampaignRerun, runCampaignAgain } from "@/server/services/campaign-rerun";
import { campaignNameFrom, nameFollowsPick } from "@/server/domain/campaign-start";
import { parseSubjectValue } from "@/server/domain/campaign-subject";
import {
  OPEN_STEPS,
  stepNoticeParams,
  type OpenStep,
  type StepNotice,
} from "@/server/domain/campaign-steps";
import { normalizeListName } from "@/server/domain/contacts/lists";
import { listReleaseChoices } from "@/server/repositories/releases";
import { COPY_RECIPIENTS, rerunNoticeParams } from "@/server/domain/campaign-rerun";
import { sendMessageToSelf } from "@/server/services/message-self-test";
import type { SelfTestState } from "./self-test-state";
import type { CopyDialogData, RunAgainState } from "./run-again-state";
import type { TemplateState } from "./template-state";

// Bound ids come back from the browser, so they are checked like any input.
// The repositories scope every query to the member's workspace on top of this.
const idSchema = z.uuid();
const pickListSchema = z.array(recipientPickSchema).max(MAX_PICKS);
const TEMPLATE_FIELDS = ["subject", "body"] as const;

export async function createCampaignAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, membership } = await requireMember();
  const { workspaceId } = membership;
  const { values, input } = readForm(formData, [...CAMPAIGN_FIELDS, "filledName", "presetId"]);
  const subject = parseSubjectValue(input.trackId);
  // The form fills the name in as the track is picked, but only with JavaScript.
  const nameFollows = nameFollowsPick(input.name ?? "", input.filledName ?? "");
  const title = subject && nameFollows ? await subjectName(workspaceId, subject) : null;
  const presetId = idSchema.safeParse(input.presetId);
  const preset = presetId.success ? await getPreset(workspaceId, presetId.data) : null;
  if (input.presetId !== undefined && !preset) {
    // Deleted in another tab. What the artist sees stays, without the preset.
    refresh();
    return {
      status: "error",
      values: {
        ...values,
        presetId: "",
        // Without the preset's name, which LinkTrack had filled in.
        ...(nameFollows ? { name: title === null ? "" : campaignNameFrom(title) } : {}),
      },
      fieldErrors: {},
      formError: "presetGone",
    };
  }
  if (title !== null) input.name = campaignNameFrom(title, preset?.name);
  const parsed = campaignSettingsSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = fieldErrorsOf(parsed.error);
    // Without a track there is nothing to name the campaign after yet.
    if (!subject) delete fieldErrors.name;
    return { status: "error", values, fieldErrors };
  }
  const { trackId, ...settings } = parsed.data;
  if (!subject || !trackId) {
    return { status: "error", values, fieldErrors: { trackId: "invalidChoice" } };
  }
  const refused = (field: "trackId" | "channelAccountId"): FormState => {
    // An email account connected since the form opened: show the choice it asks for.
    if (field === "channelAccountId") refresh();
    return { status: "error", values, fieldErrors: { [field]: "invalidChoice" } };
  };
  // Started from a list: the people step opens filtered to it.
  const list = normalizeListName(String(formData.get("list") ?? ""));
  const filter: Record<string, string> = list.ok ? { tag: list.name } : {};
  if (preset) {
    const drafted = await draftCampaignFromPreset(workspaceId, preset.id, subject, user.id, {
      settings,
    });
    if (!drafted.ok)
      return refused(drafted.error === "channelAccountId" ? drafted.error : "trackId");
    const { campaignId, added, skipped, messageRefused } = drafted;
    // Opens the first step that still needs the artist.
    if (added === 0) redirect(stepUrl(campaignId, "recipients", { kind: "created" }, filter));
    redirect(
      stepUrl(campaignId, messageRefused ? "message" : "review", { kind: "added", added, skipped }),
    );
  }
  const created = await createCampaign(workspaceId, { ...settings, ...subject }, user.id);
  if (!created.ok) return refused(created.field);
  redirect(stepUrl(created.id, "recipients", { kind: "created" }, filter));
}

const stepTargetSchema = z.enum(["stay", ...OPEN_STEPS]).catch("stay");
const PICKER_FILTERS = ["q", "tag", "genre"] as const;

function stepUrl(
  campaignId: string,
  step: OpenStep,
  notice: StepNotice | null,
  query: Record<string, string> = {},
): string {
  const params = new URLSearchParams({ ...query, ...(notice ? stepNoticeParams(notice) : {}) });
  const search = params.toString();
  return `/campaigns/${campaignId}/${step}${search ? `?${search}` : ""}`;
}

/**
 * Adds the ticked channels, one message per contact and channel, and opens the
 * step in `then`. "stay" keeps the artist on the people step with the same
 * filters, to pick more.
 */
export async function addRecipientsAction(campaignId: string, formData: FormData): Promise<void> {
  const { user, membership } = await requireMember();
  const picks = pickListSchema.safeParse(formData.getAll("recipient"));
  if (!idSchema.safeParse(campaignId).success || !picks.success) return;
  const { added, skipped } = await addRecipientChannels(
    membership.workspaceId,
    campaignId,
    picks.data,
    user.id,
  );
  // The step bar and the pages kept for "back" show what was there before.
  refresh();
  const notice: StepNotice | null =
    picks.data.length > 0 ? { kind: "added", added, skipped } : null;
  const then = stepTargetSchema.parse(formData.get("then"));
  // When nobody could be added, the artist stays to see it and pick again.
  if (then !== "stay" && (notice === null || added > 0)) {
    redirect(stepUrl(campaignId, then, notice));
  }
  const filters: Record<string, string> = {};
  for (const name of PICKER_FILTERS) {
    const value = formData.get(name);
    if (typeof value === "string" && value !== "") filters[name] = value.slice(0, 200);
  }
  redirect(stepUrl(campaignId, "recipients", notice, filters));
}

export async function removeRecipientAction(recipientId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(recipientId).success) return;
  await removeRecipient(membership.workspaceId, recipientId);
  refresh();
}

const RECIPIENT_ACCESS_FIELDS = ["allowDownload", "playLimit"] as const;

/**
 * What one recipient's listening link allows. Only select and checkbox
 * values arrive here, so anything that does not parse was tampered with and
 * changes nothing.
 */
export async function updateRecipientAccessAction(
  recipientId: string,
  formData: FormData,
): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(recipientId).success) return;
  const { input } = readForm(formData, RECIPIENT_ACCESS_FIELDS);
  const parsed = recipientAccessSchema.safeParse(input);
  if (!parsed.success) return;
  await updateRecipientAccess(membership.workspaceId, recipientId, parsed.data);
  refresh();
}

export async function saveTemplateAction(
  campaignId: string,
  _previous: TemplateState,
  formData: FormData,
): Promise<TemplateState> {
  const { membership } = await requireMember();
  const { values, input } = readForm(formData, TEMPLATE_FIELDS);
  if (!idSchema.safeParse(campaignId).success) {
    return { status: "error", values, fieldErrors: {}, formError: "notFound" };
  }
  // The sample campaign is finished and read-only.
  if (await isSampleCampaign(membership.workspaceId, campaignId)) {
    return { status: "error", values, fieldErrors: {}, formError: "notFound" };
  }
  const parsed = campaignTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  }
  const channels = readChannelTexts(formData.get("channels"));
  if (!channels.ok) return { status: "error", values, fieldErrors: channels.errors };
  const known = parseKnownMessages(formData.get("known"));
  // Text is saved as typed, so the composer shows exactly what the artist wrote.
  const saved = await saveCampaignTemplate(
    membership.workspaceId,
    campaignId,
    { subject: values.subject ?? "", body: values.body ?? "", channels: channels.texts },
    known ?? [],
  );
  if (!saved.ok) {
    if (saved.error === "changed_elsewhere") {
      // The page gets the newer message, and asks which of the two to keep.
      refresh();
      return { status: "error", values, fieldErrors: {}, formError: "changedElsewhere" };
    }
    if (saved.error === "not_found") {
      return { status: "error", values, fieldErrors: {}, formError: "notFound" };
    }
    return {
      status: "error",
      values,
      fieldErrors: {},
      problem: saved.problem,
      channel: saved.channel,
    };
  }
  refresh();
  const { rendered, personal, unrendered, missing } = saved;
  // Messages that could not be written are marked on the review step.
  const then = stepTargetSchema.parse(formData.get("then"));
  if (then !== "stay") {
    redirect(stepUrl(campaignId, then, { kind: "message", updated: rendered, kept: personal }));
  }
  return { status: "saved", rendered, personal, unrendered, missing };
}

/**
 * Saves one person's text. `shownAddress` is the address the page showed: the
 * print of the saved message is made with it, so a message that moved to
 * another address since is not approved together with the edit.
 */
export async function saveMessageTextAction(
  messageId: string,
  shownAddress: string | null,
  _previous: TemplateState,
  formData: FormData,
): Promise<TemplateState> {
  const { membership } = await requireMember();
  const { values, input } = readForm(formData, TEMPLATE_FIELDS);
  if (!idSchema.safeParse(messageId).success) {
    return { status: "error", values, fieldErrors: {}, formError: "notFound" };
  }
  const parsed = messageTextSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", values, fieldErrors: fieldErrorsOf(parsed.error) };
  }
  const saved = await saveMessageText(membership.workspaceId, messageId, {
    subject: parsed.data.subject,
    body: parsed.data.body,
  });
  if (!saved.ok) {
    if (saved.error === "render") {
      return { status: "error", values, fieldErrors: {}, problem: saved.problem };
    }
    return { status: "error", values, fieldErrors: {}, formError: saved.error };
  }
  refresh();
  return {
    status: "saved",
    rendered: 1,
    personal: 1,
    unrendered: 0,
    missing: [],
    words: wordsPrint({
      ...saved.text,
      toAddress: typeof shownAddress === "string" ? shownAddress : null,
    }),
  };
}

export type FollowUpScheduleError =
  | "not_found"
  | "not_eligible"
  | "not_contactable"
  | "invalid_date_time"
  | "invalid_time_zone"
  | "too_soon"
  | "too_late";
export type FollowUpScheduleState =
  { status: "idle" | "saved" } | { status: "error"; reason: FollowUpScheduleError };

const localDateTimeSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

export async function saveFollowUpScheduleAction(
  messageId: string,
  _previous: FollowUpScheduleState,
  formData: FormData,
): Promise<FollowUpScheduleState> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) {
    return { status: "error", reason: "not_found" };
  }
  if (await isSampleMessage(membership.workspaceId, messageId)) {
    return { status: "error", reason: "not_eligible" };
  }
  const localDateTime = localDateTimeSchema.safeParse(formData.get("followUpAt"));
  if (!localDateTime.success) {
    return { status: "error", reason: "invalid_date_time" };
  }
  const timeZone = z.string().min(1).max(100).safeParse(formData.get("timeZone"));
  if (!timeZone.success) return { status: "error", reason: "invalid_time_zone" };
  const result = await setFollowUpSchedule(membership.workspaceId, messageId, {
    localDateTime: localDateTime.data,
    timeZone: timeZone.data,
  });
  if (!result.ok) return { status: "error", reason: result.reason };
  refresh();
  return { status: "saved" };
}

export async function resetMessageTextAction(messageId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return;
  await resetMessageText(membership.workspaceId, messageId);
  refresh();
}

/** What came of "Approve" on one message: `changed` when it said something else by then. */
export type ApproveOneState = { status: "idle" | "changed" };

/**
 * Approves the message in the form, when it still says what the review page
 * showed: another tab or phone may have changed it since. The same holds for
 * "Approve all" below, which never reaches drafts added since either.
 */
export async function approveMessageAction(
  campaignId: string,
  _previous: ApproveOneState,
  formData: FormData,
): Promise<ApproveOneState> {
  const { user, membership } = await requireMember();
  const shown = shownListSchema.safeParse([
    { messageId: formData.get("messageId"), words: formData.get("words") },
  ]);
  if (!idSchema.safeParse(campaignId).success || !shown.success) return { status: "idle" };
  const { changed } = await approveShownMessages(
    membership.workspaceId,
    campaignId,
    shown.data,
    user.id,
  );
  refresh();
  return { status: changed.length > 0 ? "changed" : "idle" };
}

/** "Approve all", after the artist confirmed it: how many were approved, and which changed. */
export async function approveAllAction(
  campaignId: string,
  messages: readonly ShownMessage[],
): Promise<{ approved: number; changed: string[] }> {
  const { user, membership } = await requireMember();
  const shown = shownListSchema.safeParse(messages);
  if (!idSchema.safeParse(campaignId).success || !shown.success) {
    return { approved: 0, changed: [] };
  }
  const result = await approveShownMessages(
    membership.workspaceId,
    campaignId,
    shown.data,
    user.id,
  );
  refresh();
  return result;
}

/** Which listening page one person of a campaign gets. */
export async function choosePageAction(
  recipientId: string,
  choice: PageChoice,
): Promise<{ ok: boolean }> {
  const { membership } = await requireMember();
  const parsed = pageChoiceSchema.safeParse(choice);
  if (!idSchema.safeParse(recipientId).success || !parsed.success) return { ok: false };
  const ok = await choosePage(membership.workspaceId, recipientId, parsed.data);
  if (ok) refresh();
  return { ok };
}

/** "Send later", for the emails the artist was shown: when they may go, never whether. */
export async function setSendDelayAction(
  campaignId: string,
  messageIds: readonly string[],
  delayMinutes: number | null,
): Promise<{ ok: boolean; changed: number }> {
  const { membership } = await requireMember();
  const ids = approvalListSchema.safeParse(messageIds);
  const delay = sendDelaySchema.safeParse(delayMinutes);
  if (!idSchema.safeParse(campaignId).success || !ids.success || !delay.success) {
    return { ok: false, changed: 0 };
  }
  const changed = await setSendDelay(membership.workspaceId, campaignId, ids.data, delay.data);
  refresh();
  return { ok: true, changed };
}

export async function cancelMessageAction(messageId: string): Promise<void> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return;
  await cancelMessage(membership.workspaceId, messageId, user.id);
  refresh();
}

export async function reopenMessageAction(messageId: string): Promise<void> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return;
  if (await reopenMessage(membership.workspaceId, messageId, user.id)) {
    await rewriteSharedDrafts(membership.workspaceId, { messageId });
  }
  refresh();
}

export async function markMessageSentAction(messageId: string): Promise<void> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return;
  await markMessageSent(membership.workspaceId, messageId, user.id);
  refresh();
}

/** A reply LinkTrack could not see, such as one sent to another inbox. */
export async function markRepliedAction(messageId: string): Promise<void> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return;
  if (await isSampleMessage(membership.workspaceId, messageId)) return;
  await recordManualReply(membership.workspaceId, messageId);
  refresh();
}

/** What the "Use again" dialog needs: who would be copied and the tracks to pick from. */
export async function copyDialogDataAction(campaignId: string): Promise<CopyDialogData | null> {
  const { membership } = await requireMember();
  if (!idSchema.safeParse(campaignId).success) return null;
  const [preview, tracks, releases] = await Promise.all([
    previewCampaignRerun(membership.workspaceId, campaignId),
    listTrackChoices(membership.workspaceId),
    listReleaseChoices(membership.workspaceId),
  ]);
  if (!preview) return null;
  return {
    preview,
    tracks: tracks.map(({ id, title, version }) => ({ id, title, version })),
    releases: releases.map(({ id, title }) => ({ id, title })),
  };
}

const copyFormSchema = z.object({
  subject: z.string(),
  recipients: z.enum(COPY_RECIPIENTS),
});

/**
 * "Use again", after the artist confirmed twice: makes a new draft copy and opens
 * its review step, or its people step when they pick people anew. Nothing is
 * sent; every message needs approval.
 */
export async function copyCampaignAction(
  campaignId: string,
  _previous: RunAgainState,
  formData: FormData,
): Promise<RunAgainState> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(campaignId).success) return { status: "error", reason: "not_found" };
  if (await isSampleCampaign(membership.workspaceId, campaignId)) {
    return { status: "error", reason: "not_found" };
  }
  const choice = copyFormSchema.safeParse({
    subject: formData.get("trackId"),
    recipients: formData.get("recipients"),
  });
  const subject = choice.success ? parseSubjectValue(choice.data.subject) : null;
  if (!choice.success || !subject) return { status: "error", reason: "track_unavailable" };
  const t = await getTranslations("campaigns.runAgain");
  const result = await runCampaignAgain(membership.workspaceId, campaignId, {
    actorUserId: user.id,
    formatName: (name) => t("copyName", { name }),
    recipients: choice.data.recipients,
    ...subject,
  });
  if (!result.ok) return { status: "error", reason: result.error };
  if (choice.data.recipients === "new") redirect(`/campaigns/${result.id}/recipients?copy=1`);
  redirect(`/campaigns/${result.id}/review?${rerunNoticeParams(result)}`);
}

/**
 * Sends this exact message to the signed-in artist's own address, through the
 * campaign's mail account, so they can see which folder it lands in. The
 * recipient gets nothing and nothing is counted.
 */
export async function sendMessageToSelfAction(messageId: string): Promise<SelfTestState> {
  const { user, membership } = await requireMember();
  if (!idSchema.safeParse(messageId).success) return { status: "error", error: "not_found" };
  // Sample messages are never sent anywhere, the artist's own inbox included.
  if (await isSampleMessage(membership.workspaceId, messageId)) {
    return { status: "error", error: "not_found" };
  }
  const result = await sendMessageToSelf(
    membership.workspaceId,
    { userId: user.id, email: user.email, name: user.name },
    messageId,
  );
  if (result.ok) return { status: "sent" };
  if (result.error !== "not_sent") return { status: "error", error: result.error };
  return {
    status: "failed",
    code: result.outcome.code,
    mayHaveArrived: result.outcome.kind === "unknown",
  };
}
