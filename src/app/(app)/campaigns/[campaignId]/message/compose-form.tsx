"use client";

import { useServerAction } from "@/components/use-server-action";
import { Check, TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
  startTransition,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { PreviewPane, ShowPreview, usePhonePreview } from "@/components/phone-preview";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import {
  forgetTyped,
  keepTyped,
  parseTyped,
  readTyped,
  typedStanding,
  watchTyped,
  type TypedMessage,
} from "@/lib/unsaved-work";
import { cn } from "@/lib/utils";
import type { OpenStep } from "@/server/domain/campaign-steps";
import {
  RECIPIENT_CHANNELS,
  type ChannelTexts,
  type RecipientChannel,
} from "@/server/domain/campaigns";
import {
  bodyFor,
  messageParts,
  sameText,
  withBody,
  type MessageValues,
  type StartTexts,
} from "@/server/domain/message-compose";
import { openingText } from "@/server/domain/message-templates";
import type { PreviewSettings } from "@/server/domain/message-preview";
import type { PreviewData } from "@/server/services/campaign-preview";
import { MessageFields, messageIsValid, partIsValid } from "../../message-fields";
import { startTexts } from "../../start-texts";
import { StepBar, stepButtonClass } from "../../step-bar";
import { useStepGuard, type LeaveAnswer } from "../../step-guard";
import { idleTemplateState, type TemplateState } from "../../template-state";
import { useTemplateText } from "../../use-template-text";
import {
  InboxCheckPanel,
  type InboxCheckSettings,
} from "@/components/deliverability/inbox-check-panel";
import { useFirstError } from "@/components/use-first-error";
import type { DeliverabilityFix } from "@/server/domain/deliverability";
import { ChannelTabs, SharedText } from "./channel-tabs";
import { MessagePreviewPanel } from "./message-preview";
import { useMessageVisit } from "./message-visit";
import { SavedTemplates, type TemplateChoice } from "./saved-templates";
import { StartFrom } from "./start-from";

const STARTS_ID = "texts-to-start-from";

export function ComposeForm({
  campaignId,
  action,
  saved,
  recipientsHref,
  preview,
  previewSettings,
  inboxCheckSettings,
  templates,
  nothingToPlay,
}: {
  campaignId: string;
  action: (state: TemplateState, formData: FormData) => Promise<TemplateState>;
  /** The saved message with LF line breaks; null when nothing is saved yet. */
  saved: MessageValues | null;
  recipientsHref: string;
  preview: PreviewData;
  previewSettings: PreviewSettings;
  inboxCheckSettings: InboxCheckSettings;
  /** The workspace's saved templates, to start from or add to. */
  templates: readonly TemplateChoice[];
  /** The track, or one on the release, has no audio yet. */
  nothingToPlay: boolean;
}) {
  const t = useTranslations("campaigns.message");
  const tStarts = useTranslations("campaigns.message.starts");
  const errorText = useErrorText();
  const phonePreview = usePhonePreview();
  // On a phone, somebody who comes back to change a word wants the message, not
  // the texts to start from.
  const { cameToSaved: foldsStarts, saving } = useMessageVisit();
  const [startsOpen, setStartsOpen] = useState(false);
  const text = useTemplateText();
  const starts = useMemo(() => startTexts(tStarts), [tStarts]);
  const [state, formAction, pending, notReached] = useServerAction(action, idleTemplateState);
  const form = useFirstError(state);
  // Controlled, so React's reset after the action leaves the text in place.
  const defaultTemplate = templates.find((template) => template.isDefault) ?? null;
  const opening = openingText(saved, defaultTemplate, starts);
  // Text typed here that the server is not known to have, also from before
  // pressing Back or from a save that never got an answer.
  const stored = useSyncExternalStore(
    watchTyped,
    () => readTyped(campaignId),
    () => null,
  );
  const fromBefore = useMemo(() => parseTyped(stored), [stored]);
  /** `putBack`: this began as text from an earlier visit, which the page says. */
  const [typed, setTyped] = useState<(TypedMessage & { putBack: boolean }) | null>(null);
  const [seenSaved, setSeenSaved] = useState(saved);
  if (!sameText(saved, seenSaved)) {
    setSeenSaved(saved);
    if (typed !== null) {
      const standing = typedStanding(typed, saved);
      // Put back to the earlier text while its save was on the way: an edit too.
      const editedSince = typed.sent !== null && !sameText(typed.text, typed.sent);
      // Nothing stored: it was saved, or never differed from the saved message.
      if (standing === "saved" || (stored === null && !editedSince)) setTyped(null);
      else if (standing === "unsaved") setTyped({ ...typed, base: saved });
    }
  }
  const held = typed ?? (fromBefore === null ? null : { ...fromBefore, putBack: true });
  const values = held?.text ?? opening;
  /** The saved message became another one since: only the artist's press may replace it. */
  const moved = held !== null && typedStanding(held, saved) === "moved";
  /** The same text on the same ground, for the next edit or save. */
  const current: TypedMessage & { putBack: boolean } = {
    text: values,
    base: moved ? held.base : saved,
    sent: held?.sent ?? null,
    putBack: held?.putBack ?? false,
  };
  const setValues = (next: MessageValues | ((current: MessageValues) => MessageValues)) => {
    const text = typeof next === "function" ? next(values) : next;
    // Text edited back to what was sent is an edit too, until it is sent again.
    const editedBack = sameText(text, current.sent) && !sameText(text, values);
    setTyped({ ...current, text, sent: editedBack ? null : current.sent });
  };
  /** A template or a start: another text, no longer the one put back. */
  const pickText = (text: MessageValues) =>
    setTyped({
      ...current,
      text:
        channel === null
          ? { ...values, subject: text.subject, body: text.body }
          : withBody(values, channel, text.body),
      putBack: false,
    });
  // Any other saved message than these is newer than what the artist saw here.
  const known = JSON.stringify(current.sent === null ? [saved] : [saved, current.sent]);
  /** Which of the two buttons was pressed, so only that one looks busy. */
  const [pressed, setPressed] = useState<"next" | "stay">("next");
  const soundcloudLink = preview.track.hasSoundCloudLink === true;
  const recipientCount = preview.recipients.length;
  // Without an email there is no subject to write, and no inbox to land in.
  const usesEmail =
    recipientCount > 0
      ? preview.recipients.some((recipient) => recipient.channel === "email")
      : inboxCheckSettings.sender.fromEmail !== "";
  const isRelease = preview.track.isRelease === true;
  const failed = state.status === "error" ? state : null;
  /** Somebody who gets this text, and the first person when nobody does. */
  const firstWith = (of: RecipientChannel | null) =>
    Math.max(
      0,
      preview.recipients.findIndex((recipient) =>
        of === null ? values.channels?.[recipient.channel] === undefined : recipient.channel === of,
      ),
    );
  const [previewed, setPreviewed] = useState(() => firstWith(null));
  const fieldError = (part: "subject" | "body" | RecipientChannel) =>
    errorText(failed?.fieldErrors[part]);
  const options = { soundcloudLink, release: isRelease };
  const inUse = RECIPIENT_CHANNELS.filter(
    (channel) =>
      preview.recipients.some((recipient) => recipient.channel === channel) ||
      values.channels?.[channel] !== undefined,
  );
  /** Whose text is being written: one platform's, or null for everyone's. */
  const [picked, setPicked] = useState<RecipientChannel | null>(null);
  const channel = picked !== null && inUse.includes(picked) ? picked : null;
  const isOwn = channel !== null && values.channels?.[channel] !== undefined;
  const hasOwnTexts = inUse.some((each) => values.channels?.[each] !== undefined);
  /** Texts of platforms that were dropped on this page, to take back. */
  const [dropped, setDropped] = useState<ChannelTexts>({});
  const focusText = () =>
    form.current?.querySelector<HTMLElement>("[role=textbox][aria-multiline=true]")?.focus();
  /** The text on screen. */
  const shown: MessageValues = {
    subject: values.subject,
    body: channel === null ? values.body : bodyFor(values, channel),
  };
  const tChannels = useTranslations("sent.channels");
  const nameOf = (of: RecipientChannel | null) =>
    of === null ? t("platforms.everyone") : tChannels(of);
  const pickChannel = (next: RecipientChannel | null) => {
    setPicked(next);
    setPreviewed(firstWith(next));
  };
  // It is saved with the message, so one with a problem has to be in sight,
  // and stays there while it is being fixed.
  const [showsSubject, setShowsSubject] = useState(usesEmail);
  if (!showsSubject && (usesEmail || !partIsValid("subject", values.subject, options))) {
    setShowsSubject(true);
  }
  const withSubject =
    channel === null ? showsSubject || fieldError("subject") !== undefined : channel === "email";
  /**
   * The texts that cannot be saved. An empty one on screen says so itself when
   * it is saved; one that is not in sight has to be named before.
   */
  const sharedIsEmptyElsewhere =
    (channel !== null && values.body.trim() === "") ||
    (!withSubject && values.subject.trim() === "");
  /** A platform has only a message, so a subject tells nothing about its text. */
  const withShownSubject = <Text extends MessageValues>(text: Text): Text =>
    channel === null ? text : { ...text, subject: values.subject };
  const comparable = (texts: StartTexts): StartTexts => ({
    friend: withShownSubject(texts.friend),
    dj: withShownSubject(texts.dj),
    label: withShownSubject(texts.label),
  });
  const broken: (RecipientChannel | null)[] = [
    ...(!sharedIsEmptyElsewhere &&
    messageIsValid({ subject: values.subject, body: values.body }, options)
      ? []
      : [null]),
    ...inUse.filter((each) => {
      const own = values.channels?.[each];
      return own !== undefined && (own.trim() === "" || !partIsValid("body", own, options));
    }),
  ];
  const valid = broken.length === 0;
  // The text offered at first is not a change.
  const changed = !sameText(values, opening);
  // Sent and no longer stored: another page showed that it was saved.
  const confirmed = typed !== null && stored === null && sameText(typed.text, typed.sent);
  const unsaved = changed && !confirmed;
  /** The check is about the email, which may have a text of its own. */
  function applyFix(fix: DeliverabilityFix) {
    setValues((all) => {
      const emailHasOwn = all.channels?.email !== undefined;
      const fixed = fixText({ subject: all.subject, body: bodyFor(all, "email") }, fix);
      return withBody({ ...all, subject: fixed.subject }, emailHasOwn ? "email" : null, fixed.body);
    });
  }
  function fixText(current: MessageValues, fix: DeliverabilityFix): MessageValues {
    switch (fix) {
      case "personal_subject":
        return { ...current, subject: "{{first_name}}, a track for you" };
      case "add_greeting":
        return {
          ...current,
          body: `Hi {{first_name}},\n\n${current.body.replace(/^\s+/, "")}`,
        };
      case "add_personal_note":
        return {
          ...current,
          body: "Hi {{first_name}},\n\nI thought you might like this track.\n\n{{listen_link}}",
        };
      case "rewrite_personally":
        return {
          ...current,
          body: current.body.replace(
            /\b(?:click here|limited time|don't miss|do not miss)\b/gi,
            "I thought you might enjoy this",
          ),
        };
      case "reduce_exclamations":
        return { ...current, body: current.body.replace(/!{3,}/g, ".") };
      default:
        return current;
    }
  }

  /** The text stays stored until its save is confirmed: the answer may never come. */
  const markSent = () => {
    saving();
    const next = { ...current, sent: values };
    if (changed) keepTyped(campaignId, next);
    setTyped(next);
  };
  const saveAndOpen = (to: OpenStep) => {
    setPressed("next");
    const data = new FormData();
    data.set("subject", values.subject);
    data.set("body", values.body);
    data.set("channels", JSON.stringify(values.channels ?? {}));
    data.set("known", known);
    data.set("then", to);
    markSent();
    startTransition(() => formAction(data));
  };
  /** The step picked while a save was on its way: it opens once that is done. */
  const wanted = useRef<OpenStep | null>(null);
  // Another step in the step bar saves the text first, like the button.
  const guard = (to: OpenStep): LeaveAnswer => {
    // A second save beside one on its way could be taken for the first one.
    if (pending) {
      // Next and another step open a page of their own when they are done.
      if (pressed === "stay") wanted.current = to;
      return "saving";
    }
    if (!unsaved) return "go";
    if (!valid || moved) return "ask";
    saveAndOpen(to);
    return "saving";
  };
  const openWanted = useEffectEvent((to: OpenStep) => {
    // A save that failed says so on this page.
    if (state.status === "saved" && !notReached && valid && !moved) saveAndOpen(to);
  });
  useEffect(() => {
    const to = wanted.current;
    if (pending || to === null) return;
    wanted.current = null;
    openWanted(to);
  }, [pending]);
  // A page left with Back is kept, and must not open a step when it is seen again.
  useEffect(
    () => () => {
      wanted.current = null;
    },
    [],
  );
  /** The artist is asked about leaving: the step picked before no longer counts. */
  const onAsk = () => {
    wanted.current = null;
  };
  const discard = () => {
    onAsk();
    forgetTyped(campaignId);
    setTyped(null);
  };
  useStepGuard({ guard, unsaved, onAsk, discard });
  const takeSaved = () => {
    discard();
    // The button goes away with the text.
    form.current?.querySelector<HTMLElement>("[role=textbox]")?.focus();
  };
  /** The last save found a message this page had not shown, and replaced nothing. */
  const refused = failed?.formError === "changedElsewhere";
  // Asked in the bar, which is always in sight: the next press replaces it.
  const conflict = refused && unsaved && moved;

  useEffect(() => {
    if (!changed) {
      // The same as the saved message by now: nothing to put back. While the
      // page starts, `stored` is still null and the text is not read yet.
      if (stored !== null) forgetTyped(campaignId);
      return;
    }
    if (typed === null) return;
    // Next.js runs this again when a hidden page comes back. Sent text that is
    // no longer stored was confirmed in between, and must not return.
    if (sameText(typed.text, typed.sent) && readTyped(campaignId) === null) return;
    keepTyped(campaignId, typed);
  }, [campaignId, changed, stored, typed]);

  return (
    <form
      ref={form}
      action={formAction}
      onSubmit={markSent}
      className="flex flex-col gap-8"
      noValidate
    >
      <input type="hidden" name="known" value={known} />
      <input type="hidden" name="subject" value={values.subject} />
      <input type="hidden" name="body" value={values.body} />
      <input type="hidden" name="channels" value={JSON.stringify(values.channels ?? {})} />
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6 max-sm:gap-3">
          {unsaved && !conflict && (moved || current.putBack) ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-s-2 border-signal ps-3 text-sm"
            >
              <p>{t(moved ? "putBack.moved" : "putBack.text")}</p>
              <Button type="button" variant="outline" size="sm" onClick={takeSaved}>
                {t(saved === null ? "putBack.startOver" : "putBack.useSaved")}
              </Button>
            </div>
          ) : null}
          {inUse.length > 1 || hasOwnTexts ? (
            <ChannelTabs
              channels={inUse}
              picked={channel}
              values={values}
              broken={broken}
              onPick={pickChannel}
            />
          ) : null}
          {channel === null ? null : (
            <SharedText
              key={`choice-${channel}`}
              channel={channel}
              hasPeople={preview.recipients.some((recipient) => recipient.channel === channel)}
              values={values}
              dropped={dropped[channel]}
              onDrop={(body) => setDropped({ ...dropped, [channel]: body })}
              onChange={setValues}
              focusText={focusText}
            />
          )}
          {foldsStarts && (channel === null || isOwn) ? (
            <button
              type="button"
              aria-expanded={startsOpen}
              aria-controls={STARTS_ID}
              onClick={() => setStartsOpen(!startsOpen)}
              className="group flex first:-mt-5 min-h-11 items-center gap-3 border-b border-border py-2 text-start text-sm hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:hidden"
            >
              <PixelIcon name="down" className="size-3 shrink-0 group-aria-expanded:rotate-180" />
              {t("textsAndTemplates")}
            </button>
          ) : null}
          <div
            id={STARTS_ID}
            className={cn(
              "flex flex-col gap-6",
              foldsStarts && !startsOpen && "max-sm:hidden",
              channel !== null && !isOwn && "hidden",
            )}
          >
            <StartFrom
              values={shown}
              starts={comparable(starts)}
              templates={templates.map(withShownSubject)}
              onPick={pickText}
            />
            <SavedTemplates
              values={shown}
              starts={comparable(starts)}
              templates={templates.map(withShownSubject)}
              canSave={messageIsValid(shown, options)}
              onPick={pickText}
            />
          </div>
          {channel === null || isOwn ? (
            <MessageFields
              key={`text-${channel ?? "everyone"}`}
              values={shown}
              onChange={(next) =>
                setValues(withBody({ ...values, subject: next.subject }, channel, next.body))
              }
              errors={{ subject: fieldError("subject"), body: fieldError(channel ?? "body") }}
              soundcloudLink={soundcloudLink}
              isRelease={isRelease}
              withSubject={withSubject}
              submits={false}
            />
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-5 self-start lg:sticky lg:top-6">
          <PreviewPane preview={phonePreview} label={t("preview.window")}>
            <MessagePreviewPanel
              values={values}
              data={preview}
              settings={previewSettings}
              recipientsHref={recipientsHref}
              position={previewed}
              onPosition={setPreviewed}
            />
          </PreviewPane>
          <CheckLine
            // Only what people get counts as a greeting.
            values={
              (channel === null ? usesEmail : channel === "email")
                ? shown
                : { ...shown, subject: "" }
            }
            trackTitle={preview.track.title}
            nothingToPlay={nothingToPlay}
          />
        </div>
      </div>

      {/* Beside the text that emails get, because its fixes change that one. */}
      {usesEmail && channel === (values.channels?.email === undefined ? null : "email") ? (
        <InboxCheckPanel
          subject={values.subject}
          body={bodyFor(values, "email")}
          template={{ subject: values.subject, body: bodyFor(values, "email") }}
          settings={inboxCheckSettings}
          onApplyFix={applyFix}
        />
      ) : null}

      <StepBar
        note={
          valid
            ? t(recipientCount > 0 ? "nothingSent" : "nobodyYet")
            : broken.includes(channel)
              ? t("fixFirst")
              : t("platforms.fixFirst", { platform: nameOf(broken[0] ?? null) })
        }
        aside={<ShowPreview preview={phonePreview} />}
        message={
          conflict ? (
            <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <p className="text-signal">{errorText(failed?.formError)}</p>
              <Button type="button" variant="outline" size="sm" onClick={takeSaved}>
                {t("putBack.useSaved")}
              </Button>
            </div>
          ) : refused ? (
            changed ? null : (
              <p role="status" className="text-sm">
                {t("putBack.nowSaved")}
              </p>
            )
          ) : failed?.formError || failed?.problem ? (
            <div role="alert" className="flex flex-col gap-1 text-sm text-destructive">
              {failed.formError ? <p>{errorText(failed.formError)}</p> : null}
              {failed.problem && failed.channel ? <p>{nameOf(failed.channel)}</p> : null}
              {failed.problem
                ? text.problem(failed.problem).map((line) => <p key={line}>{line}</p>)
                : null}
            </div>
          ) : state.status === "saved" && !notReached && !changed ? (
            <SavedNotice state={state} />
          ) : null
        }
      >
        <Button
          type="submit"
          name="then"
          // A message nobody gets has nothing to review yet.
          value={recipientCount > 0 ? "review" : "recipients"}
          size="lg"
          pending={pending && pressed === "next"}
          disabled={pending || !valid}
          onClick={() => setPressed("next")}
          className={stepButtonClass}
        >
          {recipientCount > 0 ? t("next", { count: recipientCount }) : t("nextPeople")}
        </Button>
        <Button
          type="submit"
          name="then"
          value="stay"
          size="lg"
          variant="outline"
          pending={pending && pressed === "stay"}
          disabled={pending || !valid}
          onClick={() => setPressed("stay")}
          className="max-sm:px-3"
        >
          {t("saveAndStay")}
        </Button>
      </StepBar>
    </form>
  );
}

/** One line that says whether the message has what it needs, or what is missing. */
function CheckLine({
  values,
  trackTitle,
  nothingToPlay,
}: {
  values: MessageValues;
  trackTitle: string;
  nothingToPlay: boolean;
}) {
  const t = useTranslations("campaigns.message.check");
  const format = useFormatter();
  const parts = messageParts(values, trackTitle);
  const missing: ("name" | "track" | "listenLink" | "audio")[] = (
    ["name", "track", "listenLink"] as const
  ).filter((part) => !parts[part]);
  if (nothingToPlay) missing.push("audio");
  const complete = missing.length === 0;
  return (
    <p
      role="status"
      className={cn("flex items-start gap-2 text-sm", complete ? "text-success" : "text-signal")}
    >
      {complete ? (
        <Check aria-hidden className="mt-0.5 size-4 shrink-0" />
      ) : (
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      )}
      {complete
        ? t("complete")
        : t("missing", { parts: format.list(missing.map((part) => t(part))) })}
    </p>
  );
}

function SavedNotice({ state }: { state: Extract<TemplateState, { status: "saved" }> }) {
  const t = useTranslations("campaigns.message");
  const tNotice = useTranslations("campaigns.notice");
  const text = useTemplateText();
  return (
    <div role="status" className="flex flex-col gap-1 text-sm">
      <p className="text-success">
        {tNotice("message", { updated: state.rendered, kept: state.personal })}
      </p>
      {state.missing.length > 0 ? (
        <p>{t("missingForAll", { fields: text.fields(state.missing) })}</p>
      ) : null}
      {state.unrendered > 0 ? <p>{t("unrendered", { count: state.unrendered })}</p> : null}
    </div>
  );
}
