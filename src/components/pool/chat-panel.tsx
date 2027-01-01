"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  answerDownloadAction,
  blockChatAction,
  readChatAction,
  reportMessageAction,
  saveContactAction,
  sendMessageAction,
  shareEmailAction,
  type ChatChange,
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
import type { ChatMessage, ChatView, QuestionState } from "@/server/services/pool-chats";
import { chatDrafts } from "./chat-drafts";
import { setInboxCount } from "./inbox-badge";
import { ReportForm } from "./report-form";
import { useChat, type ChatTrouble } from "./use-chat";

/** A chat, or a track whose artist somebody writes to: in the pool, or its place in a private one. */
export type WhichChat =
  | { chatId: string; entryId?: undefined; placeId?: undefined }
  | { chatId?: undefined; entryId: string; placeId?: undefined }
  | { chatId?: undefined; entryId?: undefined; placeId: string };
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
 * that somebody writes from. It needs nothing around it, loads by
 * itself and never renders the page again, so what plays goes on.
 */
export function ChatPanel(props: ChatPanelProps) {
  // Another chat in the same place starts from nothing.
  return <OneChat key={props.chatId ?? props.entryId ?? props.placeId} {...props} />;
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
  const [isAtTheEnd, setAtTheEnd] = useState(true);
  /** What somebody did that ended the chat, instead of only that it is not there. */
  const [ended, setEnded] = useState<string | null>(null);
  const known = state.known;
  const chat = known?.chat ?? null;
  const name = chat?.name ?? t("someArtist");

  // What is on the screen is read, once for each new message. Nobody reads
  // the end of the chat further up, or while they pick what to report.
  const chatId = chat?.id ?? null;
  const newestForMe = known?.messages.findLast(({ from }) => from !== chat?.side)?.id;
  const isInView = isAtTheEnd && !isReporting;
  const [seen, setSeen] = useState(newestForMe);
  if (isInView && seen !== newestForMe) setSeen(newestForMe);
  useEffect(() => {
    if (!lookedAt || !isInView || !chatId || !newestForMe) return;
    readChatAction(chatId, newestForMe).then(
      (answer) => answer && setInboxCount(answer),
      // The next message, or the next visit, says it again.
      () => undefined,
    );
  }, [lookedAt, isInView, chatId, newestForMe]);

  return (
    <div className={cn("flex min-h-0 min-w-0 flex-col", className)}>
      <header className="flex items-center gap-3 border-b px-4 py-3">
        {chat ? <ArtistAvatar name={name} pictureId={null} /> : null}
        <div className="me-auto min-w-0">
          <Heading id={headingId} className="font-pixel text-xl wrap-anywhere">
            {chat ? <bdi>{name}</bdi> : t(HEADINGS[state.status])}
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
              onEnded={setEnded}
            />
          ) : null}
          <Talk
            name={name}
            messages={known.messages}
            chat={chat}
            hasOlder={known.hasOlder}
            loadOlder={loadOlder}
            change={change}
            isReporting={isReporting}
            isAtTheEnd={isAtTheEnd}
            setAtTheEnd={setAtTheEnd}
            hasUnseen={seen !== newestForMe}
          />
          {state.status === "open" && state.trouble ? (
            <p role="status" className="border-t px-4 py-2 text-sm text-muted-foreground">
              <Trouble what={state.trouble} />
            </p>
          ) : null}
          <Composer
            chat={chat}
            name={name}
            entryId={which.entryId ?? null}
            placeId={which.placeId ?? null}
            messages={known.messages}
            autoFocus={autoFocus}
            change={change}
          />
        </>
      ) : (
        <p role="status" className="p-4 text-muted-foreground">
          {state.status === "offline" || state.status === "signedOut" ? (
            <Trouble what={state.status} />
          ) : (
            (ended ?? t(state.status === "gone" ? "gone" : "loading"))
          )}
        </p>
      )}
    </div>
  );
}

const HEADINGS = {
  open: "loading",
  loading: "loading",
  offline: "loading",
  signedOut: "signedOutTitle",
  gone: "goneTitle",
} as const;

/** What keeps new messages away, and what to do about it. */
function Trouble({ what }: { what: ChatTrouble }) {
  const t = useTranslations("pool.chat");
  if (what === "offline") return t("offline");
  return t.rich("signedOut", {
    link: (words) => (
      // Another tab, so that what was typed here stays.
      <a href="/sign-in" target="_blank" className="underline underline-offset-4">
        {words}
      </a>
    ),
  });
}

type Change = ReturnType<typeof useChat>["change"];

const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2";

type Doing = "share" | "unshare" | "save" | "block" | "unblock";

/** One thing somebody can do with the chat: what it means, and its button. */
function Option({
  what,
  name,
  sharesEmail,
  pending,
  onPress,
}: {
  what: Doing;
  name: string;
  sharesEmail: boolean;
  pending: boolean;
  onPress: () => void;
}) {
  const t = useTranslations("pool.chat");
  const id = useId();
  return (
    <div className={ROW}>
      <p id={id} className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">
        {t(`${what}.text`, { name, shares: sharesEmail ? "yes" : "no" })}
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
  onEnded,
}: {
  chat: ChatView;
  name: string;
  chatId: string;
  change: Change;
  isReporting: boolean;
  setReporting: (on: boolean) => void;
  onEnded: (what: string) => void;
}) {
  const t = useTranslations("pool.chat");
  const id = useId();
  const [isOpen, setOpen] = useState(false);
  const [busy, setBusy] = useState<Doing | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const hasMessages = chat.messages.some(({ from, text }) => from !== chat.side && Boolean(text));
  const isListener = chat.side === "listener";
  const mayShare = chat.problem === null || chat.problem === "wait";

  /** Does one thing, says what happened, and closes the menu with the focus on its button. */
  const run = async (what: Doing, work: () => Promise<ChatChange>) => {
    if (busy) return;
    setBusy(what);
    const changed = await change(work);
    setBusy(null);
    const done = t(`${what}.done`, { name });
    setAnswer(changed ? done : t("failed"));
    if (changed === "gone") onEnded(done);
    if (!changed) return;
    setOpen(false);
    toggle.current?.focus();
  };
  const option = (what: Doing) => ({
    what,
    name,
    sharesEmail: chat.sharesEmail,
    pending: busy === what,
  });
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
const isNearTheEnd = (box: HTMLElement) =>
  box.scrollTop + box.clientHeight >= box.scrollHeight - NEAR_THE_END_PX;
const sizesOf = (box: HTMLElement) => `${box.clientHeight} ${box.scrollHeight}`;
const placeOf = (box: HTMLElement) => ({ sizes: sizesOf(box), top: box.scrollTop });
const NOWHERE = { sizes: "", top: 0 };

function Talk({
  name,
  messages,
  chat,
  hasOlder,
  loadOlder,
  change,
  isReporting,
  isAtTheEnd,
  setAtTheEnd,
  hasUnseen,
}: {
  name: string;
  messages: ChatMessage[];
  chat: ChatView;
  hasOlder: boolean;
  loadOlder: () => Promise<boolean>;
  change: Change;
  isReporting: boolean;
  isAtTheEnd: boolean;
  setAtTheEnd: (is: boolean) => void;
  /** The other person wrote something that was never in view. */
  hasUnseen: boolean;
}) {
  const t = useTranslations("pool.chat");
  const log = useRef<HTMLDivElement>(null);
  const [older, setOlder] = useState<"loading" | "added" | "failed" | null>(null);

  // The newest message stays in view, unless somebody reads further up. What
  // is added above keeps the place they read.
  const last = messages.at(-1)?.id;
  const first = messages[0]?.id;
  const shown = useRef<{ first?: string; last?: string; height: number }>({ height: 0 });
  /** The place, the room there was and what was in it, when they last went together. */
  const settled = useRef(NOWHERE);
  useLayoutEffect(() => {
    const box = log.current;
    if (!box) return;
    const before = shown.current;
    const isMine = messages.at(-1)?.from === chat.side;
    const isNew = last !== before.last;
    if (isNew && (before.last === undefined || isMine || (isAtTheEnd && !isReporting))) {
      box.scrollTop = box.scrollHeight;
      settled.current = placeOf(box);
    } else if (first !== before.first) {
      box.scrollTop += box.scrollHeight - before.height;
      settled.current = placeOf(box);
    }
    // A report form stays where it is. What came meanwhile is new after it.
    const waits = isNew && isReporting && !isMine;
    shown.current = { first, last: waits ? before.last : last, height: box.scrollHeight };
  }, [first, last, messages, chat.side, isAtTheEnd, isReporting]);

  // A turned phone, its keyboard or a longer draft leaves less room, and a font
  // that comes late makes the messages longer: the newest one stays in view
  // then as well.
  const stayAtTheEnd = useEffectEvent((box: HTMLElement) => {
    // Without any room, the page with the chat has been left.
    if (box.clientHeight === 0 || sizesOf(box) === settled.current.sizes) return;
    shown.current.height = box.scrollHeight;
    // A change of size alone never leads further up than this.
    const highest = Math.min(settled.current.top, box.scrollHeight - box.clientHeight);
    const hasScrolledUp = box.scrollTop < highest - 1;
    if (hasScrolledUp) setAtTheEnd(isNearTheEnd(box));
    else if (isAtTheEnd && !isReporting) box.scrollTop = box.scrollHeight;
    // With more room the end can come into view without any scrolling.
    else if (isNearTheEnd(box)) setAtTheEnd(true);
    settled.current = placeOf(box);
  });
  useEffect(() => {
    const box = log.current;
    if (!box?.firstElementChild) return;
    // A page that was left and is shown again looks at its place once in any case.
    settled.current = NOWHERE;
    const observer = new ResizeObserver(() => stayAtTheEnd(box));
    observer.observe(box);
    observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);

  const talk = (
    <div
      ref={log}
      role="log"
      aria-label={t("log", { name })}
      // Older messages and the report forms are no news.
      aria-live={older === "loading" || older === "added" || isReporting ? "off" : "polite"}
      onScroll={({ currentTarget: box }) => {
        // Told after a change of size, it may be no sign that somebody scrolled:
        // the observer looks at that in the same frame.
        if (sizesOf(box) !== settled.current.sizes) return;
        settled.current.top = box.scrollTop;
        setAtTheEnd(isNearTheEnd(box));
      }}
      // It scrolls, so the keyboard has to get in.
      tabIndex={0}
      className={cn(
        "min-h-40 flex-1 overflow-y-auto overscroll-contain p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
        // At the end, the browser's own way to hold the place looks like somebody scrolling up.
        isAtTheEnd && !isReporting && "[overflow-anchor:none]",
      )}
    >
      <div className="flex flex-col gap-3">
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
              setOlder(worked ? "added" : "failed");
              // Later than the messages, so that a screen reader leaves them alone.
              if (worked) setTimeout(() => setOlder((now) => (now === "added" ? null : now)), 500);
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
              const pause = before
                ? Date.parse(message.at) - Date.parse(before.at) > PAUSE_MS
                : true;
              // Not again after each answer, which names no track.
              const named = messages.slice(0, at).findLast(({ track }) => track !== null)?.track;
              // A question names its track itself.
              const about =
                message.track !== null && message.track !== named && message.question === null;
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
                    {message.question === null ? null : (
                      <p className="flex items-start gap-2 border px-3 py-2 text-sm wrap-anywhere">
                        <PixelIcon name="download" className="mt-0.5 shrink-0 text-signal" />
                        <span>
                          <span className="sr-only">
                            {isMine ? t("fromYou") : t("from", { name })}{" "}
                          </span>
                          {message.track === null
                            ? t("question.ask")
                            : t.rich("question.askTrack", {
                                track: () => <bdi className="font-medium">{message.track}</bdi>,
                              })}
                        </span>
                      </p>
                    )}
                    {message.text === "" ? null : (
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
                        <span className="sr-only">
                          {isMine ? t("fromYou") : t("from", { name })}{" "}
                        </span>
                        {message.text === null ? t("deleted") : <Words text={message.text} />}
                      </p>
                    )}
                    {message.question === null ? null : (
                      <Question
                        messageId={message.id}
                        state={message.question}
                        track={message.track}
                        isMine={isMine}
                        mayAnswer={chat.problem === null || chat.problem === "wait"}
                        change={change}
                      />
                    )}
                    {isReporting && !isMine && message.text ? (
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
    </div>
  );
  return (
    <>
      {talk}
      {hasUnseen && !isReporting ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="m-2 self-center"
          onClick={() => {
            const box = log.current;
            if (!box) return;
            box.scrollTop = box.scrollHeight;
            // The button goes, and the focus with it.
            box.focus({ preventScroll: true });
          }}
        >
          <PixelIcon name="down" />
          {t("newMessage")}
        </Button>
      ) : null}
    </>
  );
}

/** Where a question for a download stands, and the artist's answer to it. */
function Question({
  messageId,
  state: stateBefore,
  track,
  isMine,
  mayAnswer,
  change,
}: {
  messageId: string;
  state: QuestionState;
  track: string | null;
  isMine: boolean;
  /** Not after a block, by either side. */
  mayAnswer: boolean;
  change: Change;
}) {
  const t = useTranslations("pool.chat.question");
  const [busy, setBusy] = useState<"allow" | "decline" | null>(null);
  const [failed, setFailed] = useState(false);
  // The answer to an older message does not come back with the newest ones.
  const [answered, setAnswered] = useState<"allowed" | "declined" | null>(null);
  const isOpen = stateBefore === "waiting" || stateBefore === "declined";
  const state = isOpen && answered !== null ? answered : stateBefore;
  const says = useRef<HTMLParagraphElement>(null);
  const answer = async (allow: boolean) => {
    if (busy) return;
    setBusy(allow ? "allow" : "decline");
    const changed = await change(() => answerDownloadAction(messageId, allow));
    setBusy(null);
    setFailed(!changed);
    if (changed) setAnswered(allow ? "allowed" : "declined");
    // The button may be gone, and the focus with it.
    if (changed) says.current?.focus({ preventScroll: true });
  };
  const canAnswer = !isMine && mayAnswer && (state === "waiting" || state === "declined");
  const text = isMine
    ? t(state === "allowed" ? "allowedToYou" : state === "over" ? "over" : "waiting")
    : state === "waiting"
      ? null
      : t(state);
  const label = { track: track ?? "" };
  return (
    <>
      <p
        ref={says}
        role="status"
        tabIndex={-1}
        className="text-sm text-muted-foreground outline-none empty:hidden"
      >
        {failed ? t("failed") : text}
      </p>
      {canAnswer ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            pending={busy === "allow"}
            aria-label={t("allowLabel", label)}
            onClick={() => void answer(true)}
          >
            {t("allow")}
          </Button>
          {state === "waiting" ? (
            <Button
              type="button"
              variant="outline"
              pending={busy === "decline"}
              aria-label={t("declineLabel", label)}
              onClick={() => void answer(false)}
            >
              {t("decline")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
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

/** Nothing that was typed is lost, also not what came after it. */
const joined = (words: string, since: string) => (since === "" ? words : `${words}\n${since}`);
const COUNT_FROM = 50;
const QUICK = ["great", "play", "signed"] as const;

type NotSent = Extract<SendAnswer, { ok: false }>["code"];
/** What is wrong with the message; the other codes say why nobody can write now. */
const REFUSED = ["empty", "too_long", "too_fast", "gone", "failed", "signed_out"] as const;
const isRefused = (code: NotSent): code is (typeof REFUSED)[number] =>
  REFUSED.some((one) => one === code);

function Composer({
  chat,
  name,
  entryId,
  placeId,
  messages,
  autoFocus,
  change,
}: {
  chat: ChatView;
  name: string;
  entryId: string | null;
  placeId: string | null;
  messages: ChatMessage[];
  autoFocus: boolean;
  change: Change;
}) {
  const t = useTranslations("pool.chat");
  const id = useId();
  const key = chat.id ?? entryId ?? placeId ?? "";
  const [text, setText] = useState(() => chatDrafts.get(key)?.text ?? "");
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<NotSent | null>(null);
  const [failed, setFailed] = useState(() => chatDrafts.get(key)?.failed ?? null);
  // Only the answer was lost, and the message is there: so nothing failed.
  if (failed && messages.some(({ id: arrived }) => arrived === failed.id)) {
    setFailed(null);
    setError(null);
    if (text === failed.words) setText("");
  }
  const field = useRef<HTMLTextAreaElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (text === "") chatDrafts.delete(key);
    else chatDrafts.set(key, { text, failed });
  }, [key, text, failed]);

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
    // The answer takes the notice away again. A phone would open its keyboard over the chat.
    const isLostAgain = document.activeElement?.contains(field.current) ?? true;
    if (!isShut && !wasOpen.current && isLostAgain && matchMedia("(pointer: fine)").matches) {
      field.current?.focus({ preventScroll: true });
    }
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
      const where = { chatId: chat.id, entryId, placeId };
      answer = await sendMessageAction({ id: message.id, ...where, text: words });
      return answer.ok ? answer.chat : null;
    });
    setSending(null);
    setFailed(answer.ok ? null : message);
    if (answer.ok) return;
    setError(answer.code);
    setText((since) => joined(words, since));
    // Also for somebody who closed the chat meanwhile and opens it again.
    chatDrafts.set(key, { text: joined(words, chatDrafts.get(key)?.text ?? ""), failed: message });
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
      {chat.side === "listener" && messages.length === 0 && sending === null && text === "" ? (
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
            // Safari says so only with the old key code.
            const isWord = event.nativeEvent.isComposing || event.keyCode === 229;
            const isPlain = event.key === "Enter" && !event.shiftKey && !isWord;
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
          <PixelIcon name="dart" className="rtl:-scale-x-100" />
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
