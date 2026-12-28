"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  useEffect,
  useEffectEvent,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Disclosure } from "@/components/disclosure";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { usePhone } from "@/components/use-phone";
import { opensByTap, type AssistedChannel } from "@/server/domain/assisted-queue";
import { StepBar, stepButtonClass } from "../../campaigns/step-bar";
import {
  copyAssistedMessageAction,
  editAssistedAction,
  markAssistedSentAction,
  markSentAndCopyNextAction,
  removeAssistedAction,
} from "./actions";
import { askAbout, chatAnswered, chatOpened, isOpening, watchReturn } from "./chat-return";
import {
  initialQueueState,
  isGone,
  isTooSoon,
  leftToSend,
  MAX_NEXT,
  queueReducer,
  sendableAfter,
  shortcutFor,
  type QueueItemError,
  type QueueItemStatus,
  type QueueShortcut,
} from "./queue-state";
import { SentQuestion } from "./sent-question";

export interface QueueItemView {
  messageId: string;
  name: string;
  channel: AssistedChannel;
  followUp: boolean;
  campaignId: string;
  campaignName: string;
  trackTitle: string;
  /** The message as it will read, with the private link masked. */
  preview: string | null;
  /** Where the message is pasted: their profile, inbox or chat on the channel. */
  profileUrl: string | null;
  /** What `profileUrl` leads to: on a computer, Instagram opens the profile and not the chat. */
  opens: AssistedChannel | "instagram_profile";
  /** Phones only: a second way in when the chat link does not open. */
  instagramProfileUrl: string | null;
  copied: boolean;
  /** The track is out by now, and the text may still say that it is not. */
  outdated: boolean;
  /** Their page was opened since the copy: it was most likely sent. */
  opened: boolean;
}

/**
 * Starts the clipboard write in the same tick as the click, with the text
 * still on its way from the server: Safari refuses a write that begins after
 * an await, because by then the click no longer counts as the artist's own.
 */
async function writeClipboard(text: Promise<string>): Promise<boolean> {
  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (!clipboard) {
    await text.catch(() => undefined);
    return false;
  }
  if (typeof ClipboardItem !== "undefined" && clipboard.write) {
    try {
      const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
      await clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return true;
    } catch {
      // Some browsers take only a ready text here: try the plain write below.
    }
  }
  try {
    if (!clipboard.writeText) return false;
    await clipboard.writeText(await text);
    return true;
  } catch {
    // Refused (no permission, an insecure page, an old browser): the text is
    // shown selected so the artist can copy it by hand.
    return false;
  }
}

function inField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function queueHref(campaignId: string | null, channel: AssistedChannel | null): string {
  const query = new URLSearchParams();
  if (campaignId) query.set("campaign", campaignId);
  if (channel) query.set("channel", channel);
  return query.size > 0 ? `/sent/queue?${query}` : "/sent/queue";
}

/**
 * Opens the chat in a new tab, and says whether the browser let it: it stops
 * tabs that come too long after a press. `noopener` would hide the answer, so
 * the tie to this page is cut right after.
 */
function openTab(url: string): boolean {
  const tab = window.open(url, "_blank");
  if (tab === null) return false;
  tab.opener = null;
  return true;
}

/**
 * Leaves for the chat in this tab, so that no empty one stays behind when the
 * phone hands the address to its app (PROJECT_CONTEXT §3.6). A browser does
 * that only shortly after a press: false when it is too late.
 */
function goToChat(url: string): boolean {
  if (navigator.userActivation?.isActive === false) return false;
  window.location.assign(url);
  return true;
}

/** A letter-key hint inside a button; phones have no keyboard, so it is hidden there. */
function Key({ children }: { children: ReactNode }) {
  return (
    <kbd
      aria-hidden
      className="ms-1 hidden rounded border border-current/40 px-1 font-sans text-[0.7rem] leading-4 opacity-80 sm:inline-block pointer-coarse:hidden"
    >
      {children}
    </kbd>
  );
}

/** The button to press now: the whole width of a phone, the others below it. */
const mainButton = "max-sm:w-full";

/** Holding Enter down must not mark one person after the other as sent. */
function ignoreHeldKey(event: ReactKeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

/** Read in the handlers only; the linter takes `Date.now` there for a read during render. */
const now = () => Date.now();

const canGetIt = (item: QueueItemView | undefined): boolean =>
  item !== undefined && item.profileUrl !== null && item.preview !== null;

/**
 * The send-by-hand list. One message has focus at a time; every action has a
 * button and a letter key, and results are announced to screen readers.
 */
export function AssistedQueue({
  items,
  channels,
  channel,
  campaignId,
  knowsHow,
}: {
  items: QueueItemView[];
  /** How many wait on each channel, also on those not shown. */
  channels: { channel: AssistedChannel; count: number }[];
  /** The one channel shown, or null for all. */
  channel: AssistedChannel | null;
  campaignId: string | null;
  /** They sent something by hand before: the explanation starts folded. */
  knowsHow: boolean;
}) {
  const t = useTranslations("queue");
  const tChannels = useTranslations("sent.channels");
  const format = useFormatter();
  const router = useRouter();
  const phone = usePhone();
  /** The artist opens this chat with a real link: their phone opens the app only then. */
  const needsTap = (item: QueueItemView) =>
    phone === "ios" && item.profileUrl !== null && opensByTap(item.channel);
  /** An app takes over here, and a new tab would stay behind empty. */
  const inThisTab = (item: QueueItemView) => phone !== null && opensByTap(item.channel);
  const [state, dispatch] = useReducer(queueReducer, items, (initial) =>
    initialQueueState(initial.map((item) => item.messageId)),
  );
  const [seenItems, setSeenItems] = useState(items);
  if (items !== seenItems) {
    setSeenItems(items);
    dispatch({ type: "loaded", ids: items.map((item) => item.messageId) });
  }
  /** The message whose chat was opened from here, once the artist is back. */
  const askedId = useSyncExternalStore(watchReturn, askAbout, () => null);
  const opening = useSyncExternalStore(watchReturn, isOpening, () => false);
  const [seenAskedId, setSeenAskedId] = useState<string | null>(null);
  if (askedId !== seenAskedId) {
    setSeenAskedId(askedId);
    // The page may have been loaded again, which starts at the top.
    if (askedId !== null) dispatch({ type: "focus", id: askedId });
  }
  /** Answered with "Not yet": an opened link does not ask the same again. */
  const [notYetIds, setNotYetIds] = useState<readonly string[]>([]);
  /** A message that is not on this list: what became of it. */
  const [changed, setChanged] = useState<{
    id: string;
    name: string;
    error: QueueItemError;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [sentCount, setSentCount] = useState(0);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const copiedRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const sentRefs = useRef(new Map<string, HTMLButtonElement>());
  const openRefs = useRef(new Map<string, HTMLAnchorElement>());
  const emptyRef = useRef<HTMLDivElement>(null);
  const nextShownAt = useRef(0);
  // Focus moves only after the artist acts, never on page load. Handlers set
  // the request; the effect after the next render carries it out.
  const focusRequest = useRef<"item" | "copied" | "open" | "stay" | "sent" | null>(null);

  const byId = new Map(items.map((item) => [item.messageId, item]));
  const left = leftToSend(state);
  const finished = left.length === 0;
  /** Nothing to send now, but not done either: a message waits for its audio. */
  const stopped =
    finished && state.order.some((id) => state.statuses[id]?.error === "nothing_to_play");
  const currentId = finished ? null : (state.order[state.current] ?? null);

  useEffect(() => {
    const request = focusRequest.current;
    if (request === null) return;
    focusRequest.current = null;
    if (currentId === null) {
      emptyRef.current?.focus();
    } else if (request === "sent") {
      // Waiting for the artist's return from the other tab: Enter marks it sent.
      sentRefs.current.get(currentId)?.focus();
    } else if (request === "stay") {
      // The link is in the bar, and a page that was loaded again starts at the top.
      itemRefs.current.get(currentId)?.scrollIntoView({ block: "nearest" });
      openRefs.current.get(currentId)?.focus({ preventScroll: true });
    } else if (request === "open") {
      openRefs.current.get(currentId)?.focus();
    } else if (request === "copied") {
      const field = copiedRefs.current.get(currentId);
      field?.focus();
      field?.select();
    } else {
      itemRefs.current.get(currentId)?.focus();
    }
  });

  const statusOf = (id: string): QueueItemStatus | undefined => state.statuses[id];

  const candidatesAfter = (item: QueueItemView): string[] =>
    sendableAfter(state, item.messageId, (id) => canGetIt(byId.get(id)));

  /** Who the one-press button opens; only once this message was copied, and no other since. */
  const nextAfter = (item: QueueItemView): QueueItemView | undefined => {
    if (statusOf(item.messageId)?.replaced) return undefined;
    if (!item.copied && !statusOf(item.messageId)?.copiedText) return undefined;
    return byId.get(candidatesAfter(item)[0] ?? "");
  };

  const navigate = (direction: "next" | "previous") => {
    dispatch({ type: direction });
    focusRequest.current = "item";
  };

  /** `sending`: the artist said it was sent, so trying again is the same press. */
  const fail = (id: string, error: QueueItemError, sending = false) => {
    dispatch({ type: "failed", id, error });
    // The button was off while busy, which drops its focus.
    // An artist who went on to another person meanwhile stays there.
    if (itemRefs.current.has(id)) {
      focusRequest.current = sending && error === "unexpected" ? "sent" : "item";
    }
    setAnnouncement(t(`errors.${error}`));
  };

  /** Before a phone leaves for the chat: the way back starts with the question. */
  const leaveFor = (item: QueueItemView) => {
    // A double tap on the way out must not reach the sent button.
    nextShownAt.current = now();
    chatOpened(item.messageId);
  };

  /**
   * Opens the chat, or says what the artist has to press instead. `asks`: the
   * message was copied, so the way back asks whether it was sent.
   */
  const openChat = (
    item: QueueItemView,
    url: string,
    asks: boolean,
  ): "opened" | "blocked" | "toOpen" => {
    // Before leaving: this page may be gone right after.
    if (asks && phone !== null) leaveFor(item);
    const opened = inThisTab(item) ? goToChat(url) : openTab(url);
    if (opened) return "opened";
    chatAnswered(item.messageId);
    return inThisTab(item) ? "toOpen" : "blocked";
  };

  const wasCopied = (item: QueueItemView): boolean => {
    const status = statusOf(item.messageId);
    return item.copied || status?.replaced === true || Boolean(status?.copiedText);
  };

  const open = (item: QueueItemView) => {
    if (!item.profileUrl) return;
    const tab = openChat(item, item.profileUrl, wasCopied(item));
    const opened = tab === "opened";
    dispatch({ type: "tab", id: item.messageId, tab });
    if (opened && statusOf(item.messageId)?.copiedText) focusRequest.current = "sent";
  };

  const tabBlocked = (item: QueueItemView) => t("tabBlocked", { button: t(`open.${item.opens}`) });

  /**
   * Copies the message with its private link. With `andOpen`, a copy that
   * reached the clipboard also opens their profile or inbox, so pasting there
   * is the next step; a copy the artist must make by hand opens nothing yet.
   */
  const copy = async (item: QueueItemView, andOpen: boolean) => {
    const status = statusOf(item.messageId);
    if (!status || status.busy || isGone(status)) return;
    nextShownAt.current = 0; // The artist is on this person now: the pause is over.
    dispatch({ type: "started", id: item.messageId, busy: "copy" });
    const request = copyAssistedMessageAction(item.messageId).catch(() => null);
    const clipboard = writeClipboard(
      request.then((result) => (result?.ok ? result.text : Promise.reject(new Error("no text")))),
    );
    const result = await request;
    if (result === null) return fail(item.messageId, "unexpected");
    if (!result.ok) return fail(item.messageId, result.error);
    setAnnouncement(copied(item, result.text, await clipboard, andOpen));
  };

  /** The text is there: opens the chat when it is on the clipboard. Returns what to announce. */
  const copied = (
    item: QueueItemView,
    text: string,
    clipboardWorked: boolean,
    andOpen: boolean,
  ): string => {
    dispatch({ type: "copied", id: item.messageId, text, clipboardWorked });
    if (andOpen && needsTap(item)) {
      dispatch({ type: "tab", id: item.messageId, tab: "toOpen" });
      if (clipboardWorked) {
        focusRequest.current = "open";
        return t("copiedThenOpen", { button: t(`open.${item.opens}`) });
      }
    }
    if (clipboardWorked && andOpen && item.profileUrl !== null) {
      const tab = openChat(item, item.profileUrl, true);
      dispatch({ type: "tab", id: item.messageId, tab });
      if (tab !== "opened") {
        focusRequest.current = "open";
        return tab === "blocked"
          ? tabBlocked(item)
          : t("copiedThenOpen", { button: t(`open.${item.opens}`) });
      }
      focusRequest.current = "sent";
      if (inThisTab(item)) return t("announce.copied", { name: item.name });
      return t(`announce.copiedAndOpened.${item.opens}`, { name: item.name });
    }
    if (clipboardWorked) return t("announce.copied", { name: item.name });
    focusRequest.current = "copied";
    return t("copyManually");
  };

  /** Nobody can have sent it yet: a second press, or a chat that is still opening. */
  const isTooEarly = () => isOpening() || isTooSoon(now(), nextShownAt.current);

  /** One press between two chats: this one is sent, the next one is copied and opened. */
  const sentAndNext = async (item: QueueItemView) => {
    const status = statusOf(item.messageId);
    if (!status || status.busy || isGone(status)) return;
    if (isTooEarly()) return;
    const candidates = candidatesAfter(item).slice(0, MAX_NEXT);
    dispatch({ type: "started", id: item.messageId, busy: "sendAndNext" });
    const request = markSentAndCopyNextAction(item.messageId, candidates).catch(() => null);
    const clipboard = writeClipboard(
      request.then((result) =>
        result?.next ? result.next.text : Promise.reject(new Error("no text")),
      ),
    );
    const result = await request;
    if (result === null) return fail(item.messageId, "unexpected", true);
    if (!result.sent.ok) return fail(item.messageId, result.sent.error, true);
    const clipboardWorked = await clipboard;
    chatAnswered(item.messageId);
    setSentCount((count) => count + 1);
    dispatch({ type: "done", id: item.messageId });
    for (const { messageId, error } of result.passed) {
      dispatch({ type: "failed", id: messageId, error });
    }
    const gone = result.passed.filter(({ error }) => isGone({ error })).length;
    const said = [
      t("announce.sent", { name: item.name, count: left.length - 1 - gone }),
      ...result.passed.map(
        ({ messageId, error }) => `${byId.get(messageId)?.name}: ${t(`errors.${error}`)}`,
      ),
    ];
    const next = result.next && byId.get(result.next.messageId);
    const shown = next?.messageId ?? result.passed.at(-1)?.messageId;
    if (shown) dispatch({ type: "focus", id: shown });
    if (result.next && next) {
      nextShownAt.current = now();
      said.push(copied(next, result.next.text, clipboardWorked, true));
    } else {
      focusRequest.current = "item";
    }
    setAnnouncement(said.join(" "));
  };

  const finish = async (item: QueueItemView, how: "send" | "remove") => {
    const status = statusOf(item.messageId);
    if (!status || status.busy || isGone(status)) return;
    if (how === "send" && isTooEarly()) return;
    dispatch({ type: "started", id: item.messageId, busy: how });
    const action = how === "send" ? markAssistedSentAction : removeAssistedAction;
    const result = await action(item.messageId).catch(() => null);
    if (result === null) return fail(item.messageId, "unexpected", how === "send");
    if (!result.ok) return fail(item.messageId, result.error, how === "send");
    chatAnswered(item.messageId);
    const count = left.length - 1;
    dispatch({ type: "done", id: item.messageId });
    if (how === "send") {
      setSentCount((count) => count + 1);
      nextShownAt.current = now();
    }
    focusRequest.current = "item";
    setAnnouncement(
      how === "send"
        ? t("announce.sent", { name: item.name, count })
        : t("announce.removed", { name: item.name, count }),
    );
  };

  /** Back to a draft, on the page where its text can be changed. */
  const edit = async (item: QueueItemView) => {
    const status = statusOf(item.messageId);
    if (!status || status.busy || isGone(status)) return;
    dispatch({ type: "started", id: item.messageId, busy: "edit" });
    const result = await editAssistedAction(item.messageId).catch(() => null);
    if (result === null) return fail(item.messageId, "unexpected");
    if (!result.ok) return fail(item.messageId, result.error);
    chatAnswered(item.messageId);
    dispatch({ type: "done", id: item.messageId });
    router.push(`/campaigns/${result.campaignId}/review#${item.messageId}`);
  };

  const asked = askedId === null ? undefined : byId.get(askedId);
  const askedStatus = askedId === null ? undefined : statusOf(askedId);
  const askedError = askedStatus?.error ?? null;

  /** "Not yet": the message stays, with its chat link ready to press. */
  const notYet = (id: string) => {
    setNotYetIds((ids) => [...ids, id]);
    if (asked?.profileUrl) {
      dispatch({ type: "tab", id, tab: "toOpen" });
      focusRequest.current = "stay";
    } else {
      focusRequest.current = "item";
    }
    chatAnswered(id);
  };

  /** What happened elsewhere was read: on to the next person. */
  const known = (id: string) => {
    if (asked && askedError !== "not_copied") navigate("next");
    focusRequest.current = "item";
    chatAnswered(id);
  };

  const onShortcut = useEffectEvent((shortcut: QueueShortcut) => {
    const item = currentId ? byId.get(currentId) : undefined;
    if (!item) return;
    switch (shortcut) {
      case "copy":
        return void copy(item, true);
      case "open":
        return open(item);
      case "sent":
        return void finish(item, "send");
      case "sentAndNext":
        return nextAfter(item) ? void sentAndNext(item) : undefined;
      case "next":
      case "previous":
        return navigate(shortcut);
    }
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = shortcutFor({
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        repeat: event.repeat,
        inField: inField(event.target),
        inDialog: document.querySelector("dialog:modal") !== null,
      });
      if (shortcut === null) return;
      event.preventDefault();
      onShortcut(shortcut);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const elsewhere =
    channel === null
      ? 0
      : channels.reduce((sum, one) => sum + (one.channel === channel ? 0 : one.count), 0);

  const used = channels.filter((one) => channel === null || one.channel === channel);
  const tapToOpen = used.some((one) => phone === "ios" && opensByTap(one.channel));
  const intro = (
    <p className="max-w-2xl text-muted-foreground">
      {t(tapToOpen ? "introTapToOpen" : phone !== null ? "introPhone" : "intro", {
        count: used.length,
        channels: format.list(
          used.map((one) => tChannels(one.channel)),
          { type: "conjunction" },
        ),
      })}
      {tapToOpen && used.some((one) => !opensByTap(one.channel))
        ? ` ${t("introTrackstack")}`
        : null}
    </p>
  );

  return (
    <div className="flex flex-col gap-4">
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {askedId !== null ? (
        <SentQuestion
          key={askedId}
          messageId={askedId}
          name={asked?.name ?? (changed?.id === askedId ? changed.name || t("erased") : null)}
          problem={
            asked
              ? askedStatus && (isGone(askedStatus) || askedError === "not_copied")
                ? askedError
                : null
              : (changed?.error ?? null)
          }
          unexpected={askedError === "unexpected"}
          saving={askedStatus?.busy === "send"}
          onChecked={(error, name) => {
            if (asked) dispatch({ type: "failed", id: askedId, error });
            // Deleted, or never this artist's: there is nobody to talk about.
            else if (error === "not_found") chatAnswered(askedId);
            else setChanged({ id: askedId, name, error });
          }}
          onSent={() => asked && void finish(asked, "send")}
          onNotYet={() => notYet(askedId)}
          onKnown={() => known(askedId)}
        />
      ) : null}
      {finished ? null : knowsHow || sentCount > 0 ? (
        <Disclosure heading={<h2 className="font-pixel text-base">{t("introHeading")}</h2>}>
          {intro}
        </Disclosure>
      ) : (
        intro
      )}
      {channels.length > 1 || channel !== null ? (
        <nav aria-label={t("channelsLabel")} className="flex flex-wrap gap-2">
          {[{ channel: null, count: 0 }, ...channels].map((one) => {
            // What is on this list goes down as the artist sends; the rest is as loaded.
            const shown = channel === null || one.channel === channel;
            const onIt = (id: string) => byId.get(id)?.channel === one.channel;
            const waiting = shown
              ? one.count - [...byId.keys()].filter(onIt).length + left.filter(onIt).length
              : one.count;
            return (
              <Link
                key={one.channel ?? "all"}
                href={queueHref(campaignId, one.channel)}
                aria-current={one.channel === channel ? "page" : undefined}
                className={buttonVariants({
                  variant: one.channel === channel ? "secondary" : "outline",
                  size: "sm",
                })}
              >
                {one.channel === null
                  ? t("allChannels")
                  : t("channelCount", { channel: tChannels(one.channel), count: waiting })}
              </Link>
            );
          })}
        </nav>
      ) : null}
      {finished ? (
        <div
          ref={emptyRef}
          tabIndex={-1}
          className="flex flex-col items-start gap-3 pixel-box border bg-card p-6 focus-visible:outline-none"
        >
          <p className="font-pixel text-lg">
            {channel !== null && elsewhere > 0
              ? t(stopped ? "channelStopped" : "channelDone", {
                  channel: tChannels(channel),
                  count: elsewhere,
                })
              : items.length === 0 || stopped
                ? t("empty")
                : t("allDone")}
          </p>
          {state.order.length > 0 ? (
            <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
              {state.order.map((id) => {
                const error = statusOf(id)?.error;
                return error ? (
                  <li key={id}>
                    {byId.get(id)?.name}: {t(`errors.${error}`)}
                    <ReviewLink item={byId.get(id)} error={error} />
                  </li>
                ) : null;
              })}
            </ul>
          ) : null}
          {elsewhere > 0 ? (
            <Link href={queueHref(campaignId, null)} className={buttonVariants()}>
              {t("showOthers")}
            </Link>
          ) : null}
          <Link href="/sent" className={buttonVariants({ variant: "secondary" })}>
            {t("backToSent")}
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
            <p className="font-pixel text-base">
              {sentCount > 0
                ? t("progress", { sent: sentCount, count: left.length })
                : t("count", { count: left.length })}
            </p>
            <p className="hidden text-muted-foreground sm:block pointer-coarse:hidden">
              {t.rich("keysHint", { key: (chunks) => <kbd className="font-pixel">{chunks}</kbd> })}
            </p>
          </div>
          <ol aria-label={t("listLabel")} className="flex flex-col gap-2">
            {state.order.map((id, index) => {
              const item = byId.get(id);
              const status = statusOf(id);
              if (!item || !status) return null;
              if (index !== state.current) {
                return (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => {
                        dispatch({ type: "focus", id });
                        focusRequest.current = "item";
                      }}
                      className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 pixel-box border bg-card/60 px-4 py-2 text-start text-sm hover:bg-card focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      <span className="font-medium">{item.name}</span>
                      <Badge variant="outline">{tChannels(item.channel)}</Badge>
                      <span className="min-w-0 truncate text-muted-foreground">
                        {item.trackTitle}
                      </span>
                      {status.error ? (
                        <span className="w-full text-destructive">
                          {t(`errors.${status.error}`)}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              }
              return (
                <li key={id} aria-current="true">
                  <QueueItem
                    item={item}
                    status={status}
                    position={{ current: index + 1, total: state.order.length }}
                    itemRef={(element) => {
                      if (element) itemRefs.current.set(id, element);
                      else itemRefs.current.delete(id);
                    }}
                    copiedRef={(element) => {
                      if (element) copiedRefs.current.set(id, element);
                      else copiedRefs.current.delete(id);
                    }}
                    sentRef={(element) => {
                      if (element) sentRefs.current.set(id, element);
                      else sentRefs.current.delete(id);
                    }}
                    openRef={(element) => {
                      if (element) openRefs.current.set(id, element);
                      else openRefs.current.delete(id);
                    }}
                    inThisTab={inThisTab}
                    opening={opening}
                    asksOpened={item.opened && id !== askedId && !notYetIds.includes(id)}
                    onLeave={phone !== null && wasCopied(item) ? () => leaveFor(item) : undefined}
                    onOpened={() => {
                      // The sent button takes the link's place: a double tap must not reach it.
                      nextShownAt.current = now();
                      dispatch({ type: "tab", id, tab: "opened" });
                      focusRequest.current = "sent";
                    }}
                    onCopy={(andOpen) => void copy(item, andOpen)}
                    onSent={() => void finish(item, "send")}
                    next={nextAfter(item)}
                    needsTap={needsTap}
                    onSentAndNext={() => void sentAndNext(item)}
                    onRemove={() => void finish(item, "remove")}
                    onEdit={() => void edit(item)}
                    onSkip={() => navigate("next")}
                  />
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

/** The way to the campaign's review step, which links to each track without audio. */
function ReviewLink({ item, error }: { item: QueueItemView | undefined; error: QueueItemError }) {
  const t = useTranslations("queue");
  if ((error !== "nothing_to_play" && error !== "audio_gone") || !item) return null;
  return (
    <>
      {" "}
      <Link href={`/campaigns/${item.campaignId}/review`} className="tap-room underline">
        {t("openReview")}
      </Link>
    </>
  );
}

function QueueItem({
  item,
  status,
  position,
  itemRef,
  copiedRef,
  sentRef,
  openRef,
  inThisTab,
  opening,
  asksOpened,
  onLeave,
  onOpened,
  onCopy,
  onSent,
  next,
  needsTap,
  onSentAndNext,
  onRemove,
  onEdit,
  onSkip,
}: {
  item: QueueItemView;
  status: QueueItemStatus;
  position: { current: number; total: number };
  itemRef: (element: HTMLElement | null) => void;
  copiedRef: (element: HTMLTextAreaElement | null) => void;
  sentRef: (element: HTMLButtonElement | null) => void;
  openRef: (element: HTMLAnchorElement | null) => void;
  /** Whether this chat opens in this tab, because the phone's app takes over. */
  inThisTab: (item: QueueItemView) => boolean;
  /** A chat was opened and the artist is still here: the sent buttons wait. */
  opening: boolean;
  /** Their page was opened, so ask whether the message was sent. */
  asksOpened: boolean;
  /** On a phone, right before a link leaves for the chat of a copied message. */
  onLeave: (() => void) | undefined;
  /** The artist opened the chat with the link that was the main button. */
  onOpened: () => void;
  onCopy: (andOpen: boolean) => void;
  onSent: () => void;
  /** Who comes after this one, once this message was copied. */
  next: QueueItemView | undefined;
  /** This phone opens the chat only from a tapped link, so copying opens nothing. */
  needsTap: (item: QueueItemView) => boolean;
  onSentAndNext: () => void;
  onRemove: () => void;
  onEdit: () => void;
  onSkip: () => void;
}) {
  const t = useTranslations("queue");
  const tChannels = useTranslations("sent.channels");
  const headingId = `queue-${item.messageId}`;
  const copiedId = `queue-copied-${item.messageId}`;
  const nextId = `queue-next-${item.messageId}`;
  const moreId = `queue-more-${item.messageId}`;
  const gone = isGone(status);
  const busy = status.busy !== null;
  const copyOnly = needsTap(item);
  const nextOnlyCopied = next !== undefined && needsTap(next);
  const nextLabel = t(nextOnlyCopied ? "sentAndCopyNext" : "sentAndNext");
  const copiedAndOpened = (
    <>
      <span className="pointer-coarse:hidden">{t(`copiedAndOpened.${item.opens}`)}</span>
      <span className="hidden pointer-coarse:inline">
        {t(`copiedOnTouch.${item.opens}`, {
          name: item.name,
          button: next ? nextLabel : t("markSent"),
        })}
      </span>
    </>
  );
  // A copied message may be with them already: sending the edited one too would be twice.
  const [asksSent, setAsksSent] = useState(false);
  const copiedNow = status.copiedText !== null;
  const copiedBefore = item.copied || status.replaced;
  const mayBeSent = copiedBefore || copiedNow;
  const nextLine = next ? t("nextUp", { name: next.name, channel: tChannels(next.channel) }) : null;
  const copyIsMain = !copiedNow && (next === undefined || gone);
  /** Not `disabled`, which would drop the focus that waits there for the way back. */
  const waiting = opening && "opacity-50";
  const [more, setMore] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const morePanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The panel opens above its button, so the keyboard goes to it.
    if (more) morePanel.current?.querySelector<HTMLElement>("button:enabled, a")?.focus();
  }, [more]);
  const closeMore = () => {
    setMore(false);
    moreButton.current?.focus();
  };
  // Nothing opened with the copy: opening the chat is the next thing to do.
  const opensFirst =
    (status.tab === "blocked" || status.tab === "toOpen") && item.profileUrl !== null;
  const tabOf = (one: QueueItemView) => ({
    target: inThisTab(one) ? undefined : "_blank",
    rel: "noopener noreferrer",
  });
  const inNewTab = (one: QueueItemView) =>
    inThisTab(one) ? null : <span className="sr-only"> {t("opensInNewTab")}</span>;
  const openLink = (className: string) => (
    <a
      ref={openRef}
      onClick={() => {
        onLeave?.();
        // Later, because the link goes away with it, and must still be there
        // while the browser follows it.
        if (opensFirst) setTimeout(onOpened);
      }}
      href={item.profileUrl ?? undefined}
      {...tabOf(item)}
      aria-keyshortcuts="O"
      className={className}
    >
      {t(`open.${item.opens}`)}
      {inNewTab(item)}
      <Key>O</Key>
    </a>
  );
  const copyLabel =
    status.busy === "copy"
      ? t("copying")
      : item.profileUrl && !copyOnly
        ? t(`copyAndOpen.${item.channel}`)
        : t("copy");
  const copyButton = (className?: string) => (
    <Button
      type="button"
      size={className ? "lg" : undefined}
      variant={className ? "default" : "outline"}
      className={className}
      onClick={() => onCopy(true)}
      disabled={gone || busy}
      pending={status.busy === "copy"}
      aria-keyshortcuts="C"
    >
      {copyLabel}
      {item.profileUrl && !copyOnly ? inNewTab(item) : null}
      <Key>C</Key>
    </Button>
  );

  return (
    <article
      ref={itemRef}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="flex flex-col gap-3 pixel-box border bg-card p-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={headingId} className="font-pixel text-xl">
          {item.name}
        </h2>
        <Badge variant="secondary">{tChannels(item.channel)}</Badge>
        {item.followUp ? <Badge variant="outline">{t("followUp")}</Badge> : null}
        <span className="ms-auto text-sm text-muted-foreground">{t("position", position)}</span>
      </header>
      <p className="text-sm text-muted-foreground">
        {t("campaignLine", { track: item.trackTitle, campaign: item.campaignName })}
      </p>

      {asksOpened && !gone ? (
        <div className="flex flex-col items-start gap-2 border-s-2 border-signal ps-3 text-sm">
          <p>{t("opened.question", { name: item.name })}</p>
          <Button type="button" variant="outline" onClick={onSent} disabled={busy}>
            {t("opened.yes")}
          </Button>
        </div>
      ) : null}
      {item.outdated && !gone ? (
        <div className="flex flex-col items-start gap-2 border-s-2 border-signal ps-3 text-sm">
          <p>{t("outdated")}</p>
          {asksSent ? (
            <div
              role="group"
              aria-label={t("editAsk.question")}
              className="flex flex-col items-start gap-2"
            >
              <p className="font-medium">{t("editAsk.question")}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={onSent} disabled={busy} autoFocus>
                  {t("editAsk.sent")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={onEdit}
                  disabled={busy}
                  pending={status.busy === "edit"}
                >
                  {t("editAsk.notSent")}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={mayBeSent ? () => setAsksSent(true) : onEdit}
              disabled={busy}
              pending={status.busy === "edit"}
            >
              {t("edit")}
            </Button>
          )}
        </div>
      ) : null}
      {status.error ? (
        <p className="text-sm text-destructive">
          {t(`errors.${status.error}`)}
          <ReviewLink item={item} error={status.error} />
        </p>
      ) : null}

      {status.copiedText !== null ? (
        <div className="flex flex-col gap-2">
          <p
            className={cn(
              "text-sm",
              status.clipboardWorked && status.tab !== "blocked" ? "text-success" : "text-signal",
            )}
          >
            {!status.clipboardWorked
              ? t("copyManually")
              : status.tab === "opened"
                ? copiedAndOpened
                : status.tab === "blocked"
                  ? t("tabBlocked", { button: t(`open.${item.opens}`) })
                  : status.tab === "toOpen"
                    ? t("copiedThenOpen", { button: t(`open.${item.opens}`) })
                    : t(`copied.${item.channel}`)}
          </p>
          <label htmlFor={copiedId} className="text-sm font-medium">
            {t("copiedLabel")}
          </label>
          <textarea
            id={copiedId}
            ref={copiedRef}
            readOnly
            value={status.copiedText}
            rows={8}
            onFocus={(event) => event.currentTarget.select()}
            className="w-full rounded-md border border-input bg-background p-3 font-sans text-sm"
          />
        </div>
      ) : item.preview !== null ? (
        <div className="flex flex-col gap-2 rounded-md bg-muted/40 p-3">
          <pre className="font-sans text-sm break-words whitespace-pre-wrap">{item.preview}</pre>
          <p className="text-xs text-muted-foreground">
            {copiedBefore ? t("copiedBefore") : t("linkOnCopy")}
          </p>
        </div>
      ) : null}
      {item.profileUrl ? null : (
        <p className="text-sm text-muted-foreground">{t(`noProfile.${item.channel}`)}</p>
      )}

      {/* In the same place for every person, so nobody has to look for it after a chat. */}
      <StepBar
        spacer={false}
        note={next && !gone ? <span id={nextId}>{nextLine}</span> : null}
        message={
          more ? (
            <div
              ref={morePanel}
              id={moreId}
              role="group"
              aria-label={t("more")}
              className="flex flex-wrap items-center gap-2 border-b border-border pb-2.5"
              onKeyDown={(event) => {
                if (event.key === "Escape") closeMore();
              }}
              onClick={(event) => {
                // A link must still be there while the browser follows it.
                if (event.target instanceof Element && event.target.closest("a")) {
                  setTimeout(closeMore);
                } else closeMore();
              }}
            >
              {copyIsMain ? null : copyButton()}
              {item.profileUrl && !copyOnly ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onCopy(false)}
                  disabled={gone || busy}
                >
                  {t("copyOnly")}
                </Button>
              ) : null}
              {item.profileUrl && !opensFirst
                ? openLink(buttonVariants({ variant: "outline" }))
                : null}
              {item.instagramProfileUrl ? (
                <a
                  href={item.instagramProfileUrl}
                  {...tabOf(item)}
                  onClick={onLeave}
                  className={buttonVariants({ variant: "outline" })}
                >
                  {t("open.instagram_profile")}
                  {inNewTab(item)}
                </a>
              ) : null}
              <Button type="button" variant="outline" onClick={onRemove} disabled={gone || busy}>
                {t("remove")}
              </Button>
            </div>
          ) : null
        }
      >
        {opensFirst ? openLink(buttonVariants({ size: "lg", className: mainButton })) : null}
        {next && !gone ? (
          <Button
            ref={sentRef}
            type="button"
            size="lg"
            variant={opensFirst ? "outline" : "default"}
            className={cn(mainButton, waiting)}
            onKeyDown={ignoreHeldKey}
            onClick={onSentAndNext}
            aria-disabled={opening || undefined}
            disabled={busy}
            pending={status.busy === "sendAndNext"}
            aria-describedby={`${headingId} ${nextId}`}
            aria-keyshortcuts="N"
          >
            {status.busy === "sendAndNext"
              ? t(nextOnlyCopied ? "copyingNext" : "openingNext")
              : opening
                ? t("opening")
                : nextLabel}
            {nextOnlyCopied ? null : inNewTab(next)}
            <Key>N</Key>
          </Button>
        ) : copyIsMain ? (
          copyButton(mainButton)
        ) : null}
        <Button
          ref={next && !gone ? undefined : sentRef}
          type="button"
          size="lg"
          variant={copiedNow && !next && !opensFirst ? "default" : "outline"}
          className={cn(copiedNow && !next ? mainButton : stepButtonClass, waiting)}
          onKeyDown={ignoreHeldKey}
          onClick={onSent}
          aria-disabled={opening || undefined}
          disabled={gone || busy}
          aria-keyshortcuts="S"
        >
          {status.busy === "send" ? t("saving") : opening && !next ? t("opening") : t("markSent")}
          <Key>S</Key>
        </Button>
        {position.total > 1 ? (
          <Button type="button" size="lg" variant="outline" onClick={onSkip} aria-keyshortcuts="J">
            {t("skip")}
            <Key>J</Key>
          </Button>
        ) : null}
        <Button
          ref={moreButton}
          type="button"
          size="lg"
          variant="ghost"
          aria-expanded={more}
          aria-controls={more ? moreId : undefined}
          onClick={() => setMore((shown) => !shown)}
        >
          {t("more")}
        </Button>
      </StepBar>
    </article>
  );
}
