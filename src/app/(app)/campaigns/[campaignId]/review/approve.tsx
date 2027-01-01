"use client";

import { reachServer } from "@/lib/reach-server";
import { useServerAction } from "@/components/use-server-action";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { HoldButton } from "@/components/hold-button";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ApprovalSummary } from "@/server/domain/campaign-review";
import type { ApproveOneState } from "../../actions";
import { StepBar, stepButtonClass } from "../../step-bar";
import { dialogClass } from "../../step-guard";
import { ApprovalUnknown, useApprovalUnknown } from "./approval-unknown";
import { mayOfferPreset, PresetOffer } from "./preset-offer";
import { useUnsavedEdits } from "./unsaved-edits";

/** Sending reaches many people at once, so it takes a deliberate hold. */
export const SEND_HOLD_MS = 2000;
/** The burst plays once the hold is done, before the result replaces the question. */
const BURST_MS = 1000;
/** So many people are named when their messages changed; the rest is a number. */
const NAMED_CHANGES = 3;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A message as this page shows it: the print of its words, and who it is for. */
interface ShownMessage {
  messageId: string;
  words: string;
  name: string;
}

/** Approves the one message it belongs to. */
export function ApproveOne({
  action,
  messageId,
  words,
  name,
  byHand,
}: {
  action: (previous: ApproveOneState, formData: FormData) => Promise<ApproveOneState>;
  messageId: string;
  /** The print of what this page shows: anything else is not approved. */
  words: string;
  name: string;
  /** A direct message: approving puts it on the send-by-hand list and sends nothing. */
  byHand: boolean;
}) {
  const t = useTranslations("campaigns.review");
  const { ids, save, wordsOf, saw } = useUnsavedEdits();
  const { unknown, setUnknown } = useApprovalUnknown();
  const [state, formAction] = useServerAction<ApproveOneState>(
    action,
    { status: "idle" },
    { quiet: true, onSettled: (reached) => setUnknown(!reached) },
  );
  const [saving, setSaving] = useState(false);
  const saved = useRef(false);
  const print = useRef<HTMLInputElement>(null);
  useEffect(() => saw(messageId, words), [saw, messageId, words]);
  return (
    <form
      action={formAction}
      className="contents"
      onSubmit={(event) => {
        // The second submit, after the save, goes through as it is.
        if (saved.current || !ids.has(messageId)) {
          saved.current = false;
          // Right after a save the page may not have the new text yet.
          if (print.current) print.current.value = wordsOf(messageId, print.current.value);
          return;
        }
        // The edits are saved first, so the text approved is the one on screen.
        event.preventDefault();
        const form = event.currentTarget;
        setSaving(true);
        void save(messageId).then((ok) => {
          setSaving(false);
          if (!ok) return;
          saved.current = true;
          form.requestSubmit();
        });
      }}
    >
      <input type="hidden" name="messageId" value={messageId} />
      <input ref={print} type="hidden" name="words" value={words} />
      <Button
        type="submit"
        pending={saving}
        aria-label={t(byHand ? "approveByHandNamed" : "approveNamed", { name })}
      >
        {t(byHand ? "approveByHand" : "approve")}
      </Button>
      <p role="status" className="order-last basis-full text-sm text-signal empty:hidden">
        {unknown !== "no" ? (
          <ApprovalUnknown unknown={unknown} />
        ) : state.status === "changed" ? (
          t("changedSince")
        ) : null}
      </p>
    </form>
  );
}

/**
 * The review step's main button. It sits where "Next" sits on the steps
 * before, so it never sends by itself: it first says how many messages go out
 * and how, and asks.
 */
export function ApproveBar({
  action,
  messages,
  summary,
  from,
  later,
  sendingWorks,
  queueHref,
  waitingByHand,
  presetFrom,
}: {
  action: (
    messages: readonly { messageId: string; words: string }[],
  ) => Promise<{ approved: number; changed: string[] }>;
  /** The messages shown on this page that are ready, never drafts added since. */
  messages: readonly ShownMessage[];
  summary: ApprovalSummary;
  from: string;
  /** How many of the emails have a delay of their own ("Send later"). */
  later: number;
  /** False when the mail account is missing or paused. */
  sendingWorks: boolean;
  queueHref: string;
  /** Approved SoundCloud, Trackstack, Instagram and WhatsApp messages the artist still has to send. */
  waitingByHand: number;
  /**
   * The campaign, when it is worth keeping as a preset, and the list it went
   * to; null when a preset has its message.
   */
  presetFrom: { campaignId: string; list: string | null } | null;
}) {
  const t = useTranslations("campaigns.review.approveAll");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  const { ids, saveAll, wordsOf, saw } = useUnsavedEdits();
  const unsaved = ids.size;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const [approved, setApproved] = useState<number | null>(null);
  /** The messages that said something else by the time they were approved. */
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const { unknown, setUnknown } = useApprovalUnknown();
  const latest = useRef(messages);
  useEffect(() => {
    latest.current = messages;
    for (const { messageId, words } of messages) saw(messageId, words);
  }, [messages, saw]);
  /** What the page showed when the question opened: it can change behind it. */
  const asked = useRef<{ messageId: string; words: string }[]>([]);
  /** Whether the hold was let go too soon: just now, or before the hold under way. */
  const [letGo, setLetGo] = useState<"no" | "now" | "before">("no");
  const [held, setHeld] = useState(false);
  const [pending, startApproving] = useTransition();
  const result = useRef<HTMLDivElement>(null);
  const { total, emails, byHand, byHandChannels, leftOut, alreadyReceived } = summary;
  // No button says "send" while the artist sends one of them: the question says what happens to each.
  const group = byHand > 0 ? "approving" : "sending";
  /** Offered to the artist who approves the last message here, not on a later visit. */
  const [presetOffer, setPresetOffer] = useState<"no" | "waits" | "shown" | "never">("no");
  if (total > 0 && presetOffer !== "waits") setPresetOffer("waits");
  if (total === 0 && presetOffer === "waits") {
    const wanted = presetFrom !== null && mayOfferPreset(presetFrom.campaignId);
    setPresetOffer(wanted ? "shown" : "no");
  }
  const offersPreset = presetOffer === "shown" && total === 0 && presetFrom !== null;
  const closeOffer = useCallback(
    () => setPresetOffer((last) => (last === "shown" ? "no" : last)),
    [],
  );

  /** Hides the line about letting go, and keeps its place. */
  const hideLetGo = () => setLetGo((last) => (last === "no" ? "no" : "before"));

  function approve() {
    hideLetGo();
    setHeld(true);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    startApproving(async () => {
      const [result] = await Promise.all([
        reachServer(() => action(asked.current)),
        wait(calm ? 0 : BURST_MS),
      ]);
      setUnknown(!result.reached);
      setApproved(result.reached ? result.answer.approved : null);
      setRefused(new Set(result.reached ? result.answer.changed : []));
      setOpen(false);
      setHeld(false);
    });
  }

  // Like "Next" on the steps before, the button saves edits first, then asks.
  async function goOn() {
    setNotSaved(false);
    if (unsaved > 0) {
      setSaving(true);
      const saved = await saveAll();
      setSaving(false);
      if (!saved) {
        setNotSaved(true);
        return;
      }
    }
    asked.current = latest.current.map(({ messageId, words }) => ({
      messageId,
      words: wordsOf(messageId, words),
    }));
    changeOpen(true);
  }

  function changeOpen(next: boolean) {
    setOpen(next);
    setLetGo("no");
  }

  const note =
    total > 0
      ? t("ready", { count: total, leftOut })
      : leftOut > 0
        ? t("noneReady", { count: leftOut })
        : waitingByHand > 0
          ? t("byHandNext")
          : approved !== null || offersPreset || presetOffer === "never"
            ? t("allDone")
            : null;
  // Gone from the note as soon as the artist has approved it after all.
  const changed = messages.filter(({ messageId }) => refused.has(messageId));
  const changedNames = [...new Set(changed.map(({ name }) => name))];
  const resultLine =
    presetOffer === "never"
      ? t("noMoreOffers")
      : approved !== null && (approved > 0 || refused.size === 0)
        ? t("done", { count: approved })
        : null;
  // A campaign that is done has nothing left to press.
  if (note === null && approved === null && unknown === "no") return null;

  return (
    <>
      {/* The offer makes the bar higher, so the page's end needs more room. */}
      {offersPreset ? <div aria-hidden className="h-28 shrink-0" /> : null}
      <StepBar
        note={note}
        message={
          <>
            {notSaved ? (
              <p role="alert" className="text-sm text-destructive">
                {t("notSaved")}
              </p>
            ) : null}
            <div
              ref={result}
              tabIndex={-1}
              role="status"
              className="flex flex-col gap-1 text-sm outline-none empty:hidden"
            >
              {unknown !== "no" ? (
                <p className="text-signal">
                  <ApprovalUnknown unknown={unknown} />
                </p>
              ) : null}
              {resultLine ? <p className="text-success">{resultLine}</p> : null}
              {changed.length > 0 ? (
                <p className="text-signal">
                  {t("changedSince", {
                    count: changed.length,
                    names: format.list(
                      changedNames.length > NAMED_CHANGES
                        ? [
                            ...changedNames.slice(0, NAMED_CHANGES),
                            t("more", { count: changedNames.length - NAMED_CHANGES }),
                          ]
                        : changedNames,
                      { type: "conjunction" },
                    ),
                  })}
                </p>
              ) : null}
            </div>
            {offersPreset ? (
              <PresetOffer
                campaignId={presetFrom.campaignId}
                list={presetFrom.list}
                onLeave={closeOffer}
                onNever={() => {
                  // The button pressed is gone: the line above it takes over.
                  flushSync(() => setPresetOffer("never"));
                  result.current?.focus();
                }}
              />
            ) : null}
          </>
        }
      >
        {total > 0 ? (
          <Button size="lg" className={stepButtonClass} pending={saving} onClick={goOn}>
            {t(`${group}.button`, { count: total })}
          </Button>
        ) : waitingByHand > 0 ? (
          <Link
            href={queueHref}
            className={buttonVariants({ size: "lg", className: stepButtonClass })}
          >
            {t("sendByHand", { count: waitingByHand })}
          </Link>
        ) : null}
      </StepBar>

      <AlertDialog.Root open={open} onOpenChange={changeOpen}>
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="fixed inset-0 z-40 bg-black/70" />
          <AlertDialog.Popup
            className={dialogClass}
            // After approving, the button that opened this is gone.
            finalFocus={() => (result.current?.textContent ? result.current : true)}
          >
            <AlertDialog.Title className="font-pixel text-xl">
              {t(`${group}.title`, { count: total })}
            </AlertDialog.Title>
            <AlertDialog.Description
              render={<div />}
              className="flex flex-col gap-2 text-sm text-muted-foreground"
            >
              {emails > 0 ? (
                <p>
                  {later < emails ? `${t("emails", { count: emails - later, from })} ` : null}
                  {later > 0 ? `${t("emailsLater", { count: later, from })} ` : null}
                  {t("canCancel")}
                </p>
              ) : null}
              {emails > 0 && !sendingWorks ? (
                <p className="text-destructive">{t("sendingPaused")}</p>
              ) : null}
              {byHand > 0 ? (
                <p>
                  {t("byHand", {
                    count: byHand,
                    channels: format.list(
                      byHandChannels.map((channel) => tChannels(channel)),
                      { type: "conjunction" },
                    ),
                  })}
                </p>
              ) : null}
              {alreadyReceived > 0 ? (
                <p className="text-signal">{t("alreadyReceived", { count: alreadyReceived })}</p>
              ) : null}
              {leftOut > 0 ? <p>{t("leftOut", { count: leftOut })}</p> : null}
              {unsaved > 0 ? (
                <p className="text-signal">{t("unsaved", { count: unsaved })}</p>
              ) : null}
            </AlertDialog.Description>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <AlertDialog.Close render={<Button variant="outline" />}>
                {t("back")}
              </AlertDialog.Close>
              <span className="relative inline-flex">
                <HoldButton
                  duration={SEND_HOLD_MS}
                  fillClassName="bg-success/70"
                  filled={held}
                  pending={pending}
                  disabled={unsaved > 0}
                  hint={t(`${group}.holdHint`)}
                  question={t(`${group}.holdQuestion`, { count: total })}
                  onShortPress={() => setLetGo("now")}
                  onHoldStart={hideLetGo}
                  onHold={approve}
                >
                  {pending ? t("inProgress") : t(`${group}.confirm`, { count: total })}
                </HoldButton>
                {held ? (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute start-1/2 top-1/2 pixel-burst"
                  />
                ) : null}
              </span>
            </div>
            <p role="status" className="text-end text-sm text-signal empty:hidden">
              {letGo === "no" ? null : (
                // Keeps its place while held: without it the window shrinks, and
                // the button slides out from under the mouse.
                <span key={letGo} className={letGo === "before" ? "invisible" : undefined}>
                  {t(`${group}.keepHolding`)}
                </span>
              )}
            </p>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}
