"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  blockChatAction,
  readChatAction,
  reportMessageAction,
  saveContactAction,
  sendMessageAction,
  shareEmailAction,
  type SendAnswer,
} from "@/app/pool/inbox/actions";
import { ArtistAvatar } from "@/components/artist-avatar";
import { DeviceTime } from "@/components/device-time";
import { FormError } from "@/components/form-error";
import { PixelIcon } from "@/components/pixel/icons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useHydrated } from "@/components/use-hydrated";
import { sendByHand } from "@/lib/form";
import { newId } from "@/lib/new-id";
import { cn } from "@/lib/utils";
import {
  CHATS_A_DAY,
  IN_A_ROW,
  linkParts,
  MESSAGE_MAX,
  type StartProblem,
  type WriteProblem,
} from "@/server/domain/pool-chat";
import type { ChatMessage, ChatView } from "@/server/services/pool-chats";
import { setInboxCount } from "./inbox-badge";
import { ReportForm } from "./report-form";
import { useChat } from "./use-chat";

/** A chat, or a track in the pool whose artist somebody writes to. */
export type WhichChat =
  { chatId: string; entryId?: undefined } | { chatId?: undefined; entryId: string };
export type ChatPanelProps = WhichChat & {
  /** What the server read for the page; else the panel asks for it. */
  initial?: ChatView | null;
  /** The name of the other person is the heading of the page, or of a part of it. */
  heading?: "h1" | "h2";
  headingId?: string;
  /** With it, the panel has a button that closes it. */
  onClose?: () => void;
  /** Puts the cursor in the field, on a computer: a phone would open its keyboard over the chat. */
  autoFocus?: boolean;
  className?: string;
};

/**
 * One chat between a listener and an artist: with its id, or with the track
 * in the pool that somebody writes from. It needs nothing around it, loads by
 * itself and never renders the page again, so what plays goes on.
 */
export function ChatPanel(props: ChatPanelProps) {
  // Another chat in the same place starts from nothing.
  return <OneChat key={props.chatId ?? props.entryId} {...props} />;
}

function OneChat({
  initial = null,
  heading: Heading = "h2",
  headingId,
  onClose,
  autoFocus = false,
  className,
  ...which
}: ChatPanelProps) {
  const t = useTranslations("pool.chat");
  const tRoles = useTranslations("pool.roles");
  const { state, change, loadOlder, lookedAt } = useChat(which, initial);
  const [isReporting, setReporting] = useState(false);
  const known = state.known;
  const chat = known?.chat ?? null;
  const name = chat?.name ?? t("someArtist");

  // What is on the screen is read, once for each new message.
  const chatId = chat?.id ?? null;
  const newestForMe = known?.messages.findLast(({ from }) => from !== chat?.side)?.id;
  useEffect(() => {
    if (!lookedAt || !chatId || !newestForMe) return;
    readChatAction(chatId, newestForMe).then(
      (answer) => answer && setInboxCount(answer),
      // The next message, or the next visit, says it again.
      () => undefined,
    );
  }, [lookedAt, chatId, newestForMe]);

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col", className)}>
      <header className="flex items-center gap-3 border-b px-4 py-3">
        {chat ? <ArtistAvatar name={name} pictureId={null} /> : null}
        <div className="me-auto min-w-0">
          <Heading id={headingId} className="font-pixel text-xl wrap-anywhere">
            {chat ? <bdi>{name}</bdi> : t(state.status === "gone" ? "goneTitle" : "loading")}
          </Heading>
          {chat ? (
            <p className="text-sm text-muted-foreground">
              {chat.role ? tRoles(chat.role) : t("artist")}
            </p>
          ) : null}
        </div>
        {onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("close")}
            onClick={onClose}
          >
            <PixelIcon name="close" />
          </Button>
        ) : null}
      </header>
      {known && chat ? (
        <>
          {chat.id ? (
            <ChatOptions
              chat={chat}
              name={name}
              chatId={chat.id}
              change={change}
              isReporting={isReporting}
              setReporting={setReporting}
            />
          ) : null}
          <Talk
            name={name}
            messages={known.messages}
            chat={chat}
            hasOlder={known.hasOlder}
            loadOlder={loadOlder}
            isReporting={isReporting}
          />
          {state.status === "open" && state.isLate ? (
            <p role="status" className="border-t px-4 py-2 text-sm text-muted-foreground">
              {t("offline")}
            </p>
          ) : null}
          <Composer
            chat={chat}
            name={name}
            entryId={which.entryId ?? null}
            messages={known.messages}
            autoFocus={autoFocus}
            change={change}
          />
        </>
      ) : (
        <p role="status" className="p-4 text-muted-foreground">
          {t(state.status === "gone" ? "gone" : state.status === "offline" ? "offline" : "loading")}
        </p>
      )}
    </div>
  );
}

type Change = ReturnType<typeof useChat>["change"];

const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2";

type Doing = "share" | "unshare" | "save" | "block" | "unblock";

/** One thing somebody can do with the chat: what it means, and its button. */
function Option({
  what,
  name,
  pending,
  onPress,
}: {
  what: Doing;
  name: string;
  pending: boolean;
  onPress: () => void;
}) {
  const t = useTranslations("pool.chat");
  const id = useId();
  return (
    <div className={ROW}>
      <p id={id} className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">
        {t(`${what}.text`, { name })}
      </p>
      <Button
        type="button"
        variant="outline"
        pending={pending}
        aria-describedby={id}
        onClick={onPress}
      >
        {t(`${what}.button`)}
      </Button>
    </div>
  );
}

/** The address, blocking and reporting. */
function ChatOptions({
  chat,
  name,
  chatId,
  change,
  isReporting,
  setReporting,
}: {
  chat: ChatView;
  name: string;
  chatId: string;
  change: Change;
  isReporting: boolean;
  setReporting: (on: boolean) => void;
}) {
  const t = useTranslations("pool.chat");
  const id = useId();
  const [isOpen, setOpen] = useState(false);
  const [busy, setBusy] = useState<Doing | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const hasMessages = chat.messages.some(({ from, text }) => from !== chat.side && text !== null);
  const isListener = chat.side === "listener";
  const mayShare = chat.problem === null || chat.problem === "wait";

  /** Does one thing, says what happened, and closes the menu with the focus on its button. */
  const run = async (what: Doing, work: () => Promise<ChatView | null>) => {
    if (busy) return;
    setBusy(what);
    const changed = await change(work).catch(() => null);
    setBusy(null);
    setAnswer(changed ? t(`${what}.done`, { name }) : t("failed"));
    if (!changed) return;
    setOpen(false);
    toggle.current?.focus();
  };
  const option = (what: Doing) => ({ what, name, pending: busy === what });
  return (
    // Gives way before the messages and the field do, and scrolls then.
    <div className="flex min-h-12 flex-col overflow-y-auto overscroll-contain border-b">
      <div className="flex flex-wrap items-center gap-x-3 px-4 py-1">
        <p role="status" className="min-w-0 flex-1 text-sm wrap-anywhere text-muted-foreground">
          {answer ??
            (chat.sharesEmail ? t("sharesEmail") : chat.email ? t("hasEmail", { name }) : null)}
        </p>
        <Button
          ref={toggle}
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={isReporting ? undefined : isOpen}
          aria-controls={`${id}-options`}
          onClick={() => {
            setAnswer(null);
            if (isReporting) setReporting(false);
            else setOpen(!isOpen);
          }}
        >
          <PixelIcon name={isReporting ? "close" : "more"} />
          {t(isReporting ? "report.stop" : "options")}
        </Button>
      </div>
      {chat.email ? (
        <p className="px-4 pb-2 text-sm wrap-anywhere">
          <a
            href={`mailto:${chat.email}`}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            <bdi>{chat.email}</bdi>
          </a>
        </p>
      ) : null}
      <div
        id={`${id}-options`}
        hidden={!isOpen}
        className={isOpen ? "flex flex-col gap-4 border-t p-4" : undefined}
      >
        {isListener && chat.sharesEmail ? (
          <Option
            {...option("unshare")}
            onPress={() => run("unshare", () => shareEmailAction(chatId, false))}
          />
        ) : null}
        {isListener && !chat.sharesEmail && mayShare ? (
          <Option
            {...option("share")}
            onPress={() => run("share", () => shareEmailAction(chatId, true))}
          />
        ) : null}
        {chat.contactId ? (
          <Link
            href={`/contacts/${chat.contactId}`}
            className={cn(buttonVariants({ variant: "outline" }), "self-start")}
          >
            {t("openContact")}
          </Link>
        ) : chat.email ? (
          <Option
            {...option("save")}
            onPress={() => run("save", () => saveContactAction(chatId))}
          />
        ) : null}
        {chat.youBlocked ? (
          <Option
            {...option("unblock")}
            onPress={() => run("unblock", () => blockChatAction(chatId, false))}
          />
        ) : (
          <Option
            {...option("block")}
            onPress={() => run("block", () => blockChatAction(chatId, true))}
          />
        )}
        {hasMessages ? (
          <div className={ROW}>
            <p
              id={`${id}-report`}
              className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground"
            >
              {t("report.text")}
            </p>
            <Button
              type="button"
              variant="outline"
              aria-describedby={`${id}-report`}
              onClick={() => {
                setOpen(false);
                setAnswer(t("report.pick"));
                setReporting(true);
                toggle.current?.focus();
              }}
            >
              {t("report.button")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A longer silence than this shows when the next message came. */
const PAUSE_MS = 60 * 60 * 1000;
/** So near to the end somebody reads what comes in. */
const NEAR_THE_END_PX = 120;

function Talk({
  name,
  messages,
  chat,
  hasOlder,
  loadOlder,
  isReporting,
}: {
  name: string;
  messages: ChatMessage[];
  chat: ChatView;
  hasOlder: boolean;
  loadOlder: () => Promise<boolean>;
  isReporting: boolean;
}) {
  const t = useTranslations("pool.chat");
  const log = useRef<HTMLDivElement>(null);
  const [older, setOlder] = useState<"loading" | "failed" | null>(null);

  // The newest message stays in view, unless somebody reads further up. What
  // is added above keeps the place they read.
  const last = messages.at(-1)?.id;
  const first = messages[0]?.id;
  const shown = useRef<{ first?: string; last?: string; height: number }>({ height: 0 });
  useLayoutEffect(() => {
    const box = log.current;
    if (!box) return;
    const before = shown.current;
    const isMine = messages.at(-1)?.from === chat.side;
    const wasAtTheEnd = box.scrollTop + box.clientHeight >= before.height - NEAR_THE_END_PX;
    if (last !== before.last && (before.last === undefined || isMine || wasAtTheEnd)) {
      box.scrollTop = box.scrollHeight;
    } else if (first !== before.first) {
      box.scrollTop += box.scrollHeight - before.height;
    }
    shown.current = { first, last, height: box.scrollHeight };
  }, [first, last, messages, chat.side]);

  return (
    <div
      ref={log}
      role="log"
      aria-label={t("log", { name })}
      // Older messages and the report forms are no news.
      aria-live={older === "loading" || isReporting ? "off" : "polite"}
      // It scrolls, so the keyboard has to get in.
      tabIndex={0}
      className="flex min-h-40 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      {hasOlder ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-center"
          pending={older === "loading"}
          onClick={async () => {
            setOlder("loading");
            const worked = await loadOlder();
            setOlder(worked ? null : "failed");
            // The button may be gone, and the focus with it.
            log.current?.focus({ preventScroll: true });
          }}
        >
          {t("older")}
        </Button>
      ) : null}
      {older === "failed" ? <p className="self-center text-sm">{t("failed")}</p> : null}
      {messages.length === 0 ? (
        <p className="mx-auto max-w-sm text-center text-sm text-muted-foreground">
          {t(chat.side === "listener" ? "privacyListener" : "privacyArtist", { name })}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {messages.map((message, at) => {
            const before = messages[at - 1];
            const isMine = message.from === chat.side;
            const pause = before ? Date.parse(message.at) - Date.parse(before.at) > PAUSE_MS : true;
            // Not again after each answer, which names no track.
            const named = messages.slice(0, at).findLast(({ track }) => track !== null)?.track;
            const about = message.track !== null && message.track !== named;
            return (
              <Fragment key={message.id}>
                {pause || about ? (
                  <li className="mt-2 text-center text-xs wrap-anywhere text-muted-foreground">
                    {pause ? <DeviceTime at={new Date(message.at)} className="block" /> : null}
                    {about ? (
                      <span>{t.rich("about", { track: () => <bdi>{message.track}</bdi> })}</span>
                    ) : null}
                  </li>
                ) : null}
                <li
                  className={cn(
                    "flex max-w-[85%] flex-col gap-2",
                    isMine ? "items-end self-end" : "items-start self-start",
                  )}
                >
                  <p
                    dir="auto"
                    className={cn(
                      "px-3 py-2 text-base wrap-anywhere whitespace-pre-wrap",
                      message.text === null
                        ? "border border-dashed text-muted-foreground"
                        : isMine
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-secondary-foreground",
                    )}
                  >
                    <span className="sr-only">{isMine ? t("fromYou") : t("from", { name })} </span>
                    {message.text === null ? t("deleted") : <Words text={message.text} />}
                  </p>
                  {isReporting && !isMine && message.text !== null ? (
                    <ReportForm
                      // Made after a press, never on the server, so the id can be bound here.
                      action={reportMessageAction.bind(null, message.id)}
                      about="message"
                      title={message.text.slice(0, 60)}
                      reported={message.reported}
                    />
                  ) : null}
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Only addresses of this site can be pressed. */
function Words({ text }: { text: string }) {
  const hydrated = useHydrated();
  if (!hydrated) return text;
  return linkParts(text, window.location.origin).map(({ text: words, href }, at) =>
    href ? (
      <a
        key={at}
        href={href}
        target="_blank"
        rel="noopener"
        className="underline underline-offset-4"
      >
        {words}
      </a>
    ) : (
      words
    ),
  );
}

/** What somebody typed and did not send, while this page is open. */
const drafts = new Map<string, string>();
const COUNT_FROM = 50;
const QUICK = ["great", "play", "signed"] as const;

type NotSent = Extract<SendAnswer, { ok: false }>["code"];
/** What is wrong with the message; the other codes say why nobody can write now. */
const REFUSED = ["empty", "too_long", "too_fast", "gone", "failed"] as const;
const isRefused = (code: NotSent): code is (typeof REFUSED)[number] =>
  REFUSED.some((one) => one === code);

function Composer({
  chat,
  name,
  entryId,
  messages,
  autoFocus,
  change,
}: {
  chat: ChatView;
  name: string;
  entryId: string | null;
  messages: ChatMessage[];
  autoFocus: boolean;
  change: Change;
}) {
  const t = useTranslations("pool.chat");
  const id = useId();
  const key = chat.id ?? entryId ?? "";
  const [text, setText] = useState(() => drafts.get(key) ?? "");
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<NotSent | null>(null);
  const [failed, setFailed] = useState<{ id: string; words: string } | null>(null);
  // Only the answer was lost, and the message is there: so nothing failed.
  if (failed && messages.some(({ id: arrived }) => arrived === failed.id)) {
    setFailed(null);
    setError(null);
    if (text === failed.words) setText("");
  }
  const field = useRef<HTMLTextAreaElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (text === "") drafts.delete(key);
    else drafts.set(key, text);
  }, [key, text]);

  useEffect(() => {
    if (autoFocus && matchMedia("(pointer: fine)").matches) field.current?.focus();
  }, [autoFocus]);
  // The third message takes the field away, and the focus with it.
  const isShut = chat.problem !== null;
  const wasOpen = useRef(!isShut);
  useEffect(() => {
    // On nothing, or on what is around it, such as a dialog that caught it.
    const isLost = document.activeElement?.contains(notice.current) ?? true;
    if (isShut && wasOpen.current && isLost) notice.current?.focus({ preventScroll: true });
    wasOpen.current = !isShut;
  }, [isShut]);

  const send = async () => {
    // From the field: a press from before the page was ready knows no `text`.
    const words = (field.current?.value ?? "").trim();
    // Also from the button: the focus is where the next message goes.
    field.current?.focus();
    if (words === "" || sending !== null) return;
    // The same words again have the same id: the server may have them already.
    const message = failed?.words === words ? failed : { id: newId(), words };
    setText("");
    setSending(words);
    setError(null);
    let answer: SendAnswer = { ok: false, code: "failed" };
    await change(async () => {
      answer = await sendMessageAction({ id: message.id, chatId: chat.id, entryId, text: words });
      return answer.ok ? answer.chat : null;
    }).catch(() => null);
    setSending(null);
    setFailed(answer.ok ? null : message);
    if (answer.ok) return;
    setError(answer.code);
    // Nothing that was typed is lost, also not what came after it.
    setText((since) => (since === "" ? words : `${words}\n${since}`));
  };

  const whyNot = (problem: WriteProblem | StartProblem) =>
    t(`problems.${problem}`, { name, count: IN_A_ROW, most: CHATS_A_DAY });
  const whyNotSent = (code: NotSent) =>
    isRefused(code) ? t(`errors.${code}`, { max: MESSAGE_MAX }) : whyNot(code);

  if (chat.problem !== null) {
    return (
      <div ref={notice} role="status" tabIndex={-1} className="border-t p-4 text-sm outline-none">
        {whyNot(chat.problem)}
      </div>
    );
  }
  const left = MESSAGE_MAX - text.length;
  return (
    <form
      action={() => void send()}
      onSubmit={(event) => sendByHand(event, () => void send())}
      className="flex flex-col gap-2 border-t p-3"
    >
      {sending === null ? null : (
        <p
          dir="auto"
          aria-hidden
          className="max-w-[85%] self-end bg-primary px-3 py-2 wrap-anywhere whitespace-pre-wrap text-primary-foreground opacity-60"
        >
          {sending}
        </p>
      )}
      {messages.length === 0 && sending === null && text === "" ? (
        <div role="group" aria-label={t("quick.label")} className="flex flex-wrap gap-2">
          {QUICK.map((words) => (
            <Button
              key={words}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setText(t(`quick.${words}`));
                field.current?.focus();
              }}
            >
              {t(`quick.${words}`)}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="flex items-end gap-2">
        <label htmlFor={`${id}-text`} className="sr-only">
          {t("field", { name })}
        </label>
        <Textarea
          ref={field}
          id={`${id}-text`}
          dir="auto"
          rows={1}
          value={text}
          maxLength={MESSAGE_MAX}
          placeholder={t("placeholder")}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-says`}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // A phone's Enter begins a new line, and one that ends a word in Japanese sends nothing.
            const isPlain =
              event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing;
            if (!isPlain || !matchMedia("(pointer: fine)").matches) return;
            event.preventDefault();
            void send();
          }}
          className="max-h-32 min-h-11 md:text-base"
        />
        <Button
          type="submit"
          className="size-11 px-0"
          aria-label={t("send")}
          aria-busy={sending !== null || undefined}
        >
          <PixelIcon name="send" />
        </Button>
      </div>
      <div id={`${id}-says`} className="flex flex-col gap-1 empty:hidden">
        {left < COUNT_FROM ? (
          <p className="text-xs text-muted-foreground">{t("left", { count: left })}</p>
        ) : null}
        <FormError message={error && whyNotSent(error)} />
      </div>
    </form>
  );
}
