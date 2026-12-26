"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useReducer, useRef, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AssistedChannel } from "@/server/domain/assisted-queue";
import type { NotContactableReason } from "@/server/services/suppression";
import { copyAssistedMessageAction, markAssistedSentAction, removeAssistedAction } from "./actions";
import {
  initialQueueState,
  isGone,
  queueReducer,
  shortcutFor,
  type QueueItemError,
  type QueueItemStatus,
  type QueueShortcut,
} from "./queue-state";

export interface QueueItemView {
  messageId: string;
  name: string;
  channel: AssistedChannel;
  followUp: boolean;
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
  notContactable: NotContactableReason | null;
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

/** A letter-key hint inside a button; phones have no keyboard, so it is hidden there. */
function Key({ children }: { children: ReactNode }) {
  return (
    <kbd
      aria-hidden
      className="ms-1 hidden rounded border border-current/40 px-1 font-sans text-[0.7rem] leading-4 opacity-80 sm:inline-block"
    >
      {children}
    </kbd>
  );
}

/**
 * The send-by-hand list. One message has focus at a time; every action has a
 * button and a letter key, and results are announced to screen readers.
 */
export function AssistedQueue({ items }: { items: QueueItemView[] }) {
  const t = useTranslations("queue");
  const tChannels = useTranslations("sent.channels");
  const [state, dispatch] = useReducer(queueReducer, items, (initial) =>
    initialQueueState(initial.map((item) => item.messageId)),
  );
  const [announcement, setAnnouncement] = useState("");
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const copiedRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const sentRefs = useRef(new Map<string, HTMLButtonElement>());
  const emptyRef = useRef<HTMLDivElement>(null);
  // Focus moves only after the artist acts, never on page load. Handlers set
  // the request; the effect after the next render carries it out.
  const focusRequest = useRef<"item" | "copied" | "sent" | null>(null);

  const byId = new Map(items.map((item) => [item.messageId, item]));
  const currentId = state.order[state.current] ?? null;

  useEffect(() => {
    const request = focusRequest.current;
    if (request === null) return;
    focusRequest.current = null;
    if (currentId === null) {
      emptyRef.current?.focus();
    } else if (request === "sent") {
      // Waiting for the artist's return from the other tab: Enter marks it sent.
      sentRefs.current.get(currentId)?.focus();
    } else if (request === "copied") {
      const field = copiedRefs.current.get(currentId);
      field?.focus();
      field?.select();
    } else {
      itemRefs.current.get(currentId)?.focus();
    }
  });

  const statusOf = (id: string): QueueItemStatus | undefined => state.statuses[id];

  const navigate = (direction: "next" | "previous") => {
    dispatch({ type: direction });
    focusRequest.current = "item";
  };

  const fail = (id: string, error: QueueItemError) => {
    dispatch({ type: "failed", id, error });
    setAnnouncement(t(`errors.${error}`));
  };

  const open = (item: QueueItemView) => {
    if (!item.profileUrl) return;
    window.open(item.profileUrl, "_blank", "noopener,noreferrer");
  };

  /**
   * Copies the message with its private link. With `andOpen`, a copy that
   * reached the clipboard also opens their profile or inbox, so pasting there
   * is the next step; a copy the artist must make by hand opens nothing yet.
   */
  const copy = async (item: QueueItemView, andOpen: boolean) => {
    const status = statusOf(item.messageId);
    if (!status || status.busy || isGone(status)) return;
    dispatch({ type: "started", id: item.messageId, busy: "copy" });
    const request = copyAssistedMessageAction(item.messageId).catch(() => null);
    const clipboard = writeClipboard(
      request.then((result) => (result?.ok ? result.text : Promise.reject(new Error("no text")))),
    );
    const result = await request;
    if (result === null) return fail(item.messageId, "unexpected");
    if (!result.ok) return fail(item.messageId, result.error);
    const clipboardWorked = await clipboard;
    const opened = clipboardWorked && andOpen && item.profileUrl !== null;
    dispatch({ type: "copied", id: item.messageId, text: result.text, clipboardWorked, opened });
    if (opened) {
      open(item);
      focusRequest.current = "sent";
      setAnnouncement(t(`announce.copiedAndOpened.${item.opens}`, { name: item.name }));
      return;
    }
    setAnnouncement(
      clipboardWorked ? t("announce.copied", { name: item.name }) : t("copyManually"),
    );
    if (!clipboardWorked) focusRequest.current = "copied";
  };

  const finish = async (item: QueueItemView, how: "send" | "remove") => {
    const status = statusOf(item.messageId);
    if (!status || status.busy || isGone(status)) return;
    dispatch({ type: "started", id: item.messageId, busy: how });
    const action = how === "send" ? markAssistedSentAction : removeAssistedAction;
    const result = await action(item.messageId).catch(() => null);
    if (result === null) return fail(item.messageId, "unexpected");
    if (!result.ok) return fail(item.messageId, result.error);
    const left = state.order.length - 1;
    dispatch({ type: "done", id: item.messageId });
    focusRequest.current = "item";
    setAnnouncement(
      how === "send"
        ? t("announce.sent", { name: item.name, count: left })
        : t("announce.removed", { name: item.name, count: left }),
    );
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
      });
      if (shortcut === null) return;
      event.preventDefault();
      onShortcut(shortcut);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {state.order.length === 0 ? (
        <div
          ref={emptyRef}
          tabIndex={-1}
          className="flex flex-col items-start gap-3 pixel-box border bg-card p-6 focus-visible:outline-none"
        >
          <p className="font-pixel text-lg">{items.length === 0 ? t("empty") : t("allDone")}</p>
          <Link href="/sent" className={buttonVariants({ variant: "secondary" })}>
            {t("backToSent")}
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
            <p className="font-pixel text-base">{t("count", { count: state.order.length })}</p>
            <p className="hidden text-muted-foreground sm:block">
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
                    onCopy={(andOpen) => void copy(item, andOpen)}
                    onSent={() => void finish(item, "send")}
                    onRemove={() => void finish(item, "remove")}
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

function QueueItem({
  item,
  status,
  position,
  itemRef,
  copiedRef,
  sentRef,
  onCopy,
  onSent,
  onRemove,
  onSkip,
}: {
  item: QueueItemView;
  status: QueueItemStatus;
  position: { current: number; total: number };
  itemRef: (element: HTMLElement | null) => void;
  copiedRef: (element: HTMLTextAreaElement | null) => void;
  sentRef: (element: HTMLButtonElement | null) => void;
  onCopy: (andOpen: boolean) => void;
  onSent: () => void;
  onRemove: () => void;
  onSkip: () => void;
}) {
  const t = useTranslations("queue");
  const tChannels = useTranslations("sent.channels");
  const headingId = `queue-${item.messageId}`;
  const copiedId = `queue-copied-${item.messageId}`;
  const gone = isGone(status);
  const blocked = gone || item.notContactable !== null;
  const busy = status.busy !== null;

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

      {item.notContactable && !gone ? (
        <p className="text-sm text-destructive">{t(`notContactable.${item.notContactable}`)}</p>
      ) : null}
      {status.error ? (
        <p className="text-sm text-destructive">{t(`errors.${status.error}`)}</p>
      ) : null}

      {status.copiedText !== null ? (
        <div className="flex flex-col gap-2">
          <p className={cn("text-sm", status.clipboardWorked ? "text-success" : "text-signal")}>
            {!status.clipboardWorked
              ? t("copyManually")
              : status.opened
                ? t(`copiedAndOpened.${item.opens}`)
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
            {item.copied ? t("copiedBefore") : t("linkOnCopy")}
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={() => onCopy(true)}
          disabled={blocked || busy}
          pending={status.busy === "copy"}
          aria-keyshortcuts="C"
        >
          {status.busy === "copy"
            ? t("copying")
            : item.profileUrl
              ? t(`copyAndOpen.${item.channel}`)
              : t("copy")}
          {item.profileUrl ? <span className="sr-only"> {t("opensInNewTab")}</span> : null}
          <Key>C</Key>
        </Button>
        {item.profileUrl ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => onCopy(false)}
              disabled={blocked || busy}
            >
              {t("copyOnly")}
            </Button>
            <a
              href={item.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-keyshortcuts="O"
              className={buttonVariants({ variant: "outline" })}
            >
              {t(`open.${item.opens}`)}
              <span className="sr-only"> {t("opensInNewTab")}</span>
              <Key>O</Key>
            </a>
            {item.instagramProfileUrl ? (
              <a
                href={item.instagramProfileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "ghost" })}
              >
                {t("open.instagram_profile")}
                <span className="sr-only"> {t("opensInNewTab")}</span>
              </a>
            ) : null}
          </>
        ) : (
          <span className="text-sm text-muted-foreground">{t(`noProfile.${item.channel}`)}</span>
        )}
        <Button
          ref={sentRef}
          type="button"
          variant={status.opened ? "default" : "secondary"}
          onClick={onSent}
          disabled={blocked || busy}
          aria-keyshortcuts="S"
        >
          {status.busy === "send" ? t("saving") : t("markSent")}
          <Key>S</Key>
        </Button>
        <Button type="button" variant="outline" onClick={onSkip} aria-keyshortcuts="J">
          {t("skip")}
          <Key>J</Key>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRemove}
          disabled={gone || busy}
          className="ms-auto"
        >
          {t("remove")}
        </Button>
      </div>
    </article>
  );
}
