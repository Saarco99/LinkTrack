import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { ArtistAvatar } from "@/components/artist-avatar";
import { AutoRefresh } from "@/components/auto-refresh";
import { DeviceTime } from "@/components/device-time";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { InboxBadge, NewCount } from "@/components/pool/inbox-badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireInbox, type InboxOwner } from "@/server/auth/session";
import { listChats, type ChatReader, type ChatSummary } from "@/server/services/pool-chats";
import { poolIsThereFor } from "@/server/services/listeners";
import { countNew, inboxEmailIsOn, listNews } from "@/server/services/pool-news";
import { listSentPromos } from "@/server/services/sent-to-you-list";
import { systemMailEnabled } from "@/server/services/system-mail";
import { EmailSwitch } from "./email-switch";
import { FollowNews } from "./follow-news";
import { NewsList } from "./news-list";
import { RefreshOnReturn } from "./refresh-on-return";
import { SentList } from "./sent-list";

const PARTS = ["sent", "messages", "notifications"] as const;
type Part = (typeof PARTS)[number];
const DAY_MS = 24 * 60 * 60 * 1000;

const viewSchema = z.object({
  show: z.enum(PARTS).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(500).catch(1),
});

function addressOf(show: Part, page = 1): string {
  const query = new URLSearchParams();
  if (show !== "messages") query.set("show", show);
  if (page > 1) query.set("page", String(page));
  return query.size > 0 ? `/pool/inbox?${query}` : "/pool/inbox";
}

export default async function InboxPage({ searchParams }: PageProps<"/pool/inbox">) {
  // Before the title: it would tell of a pool that is off.
  const { hasChats } = await requireInbox();
  const [t, tCommon] = await Promise.all([
    getTranslations("pool.inbox"),
    getTranslations("common"),
  ]);
  return (
    <>
      <PageTitle tagline={hasChats ? "poolInbox" : "sentToYou"}>{t("title")}</PageTitle>
      <Suspense fallback={<PageLoading>{tCommon("loading")}</PageLoading>}>
        <Inbox searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Inbox({ searchParams }: Pick<PageProps<"/pool/inbox">, "searchParams">) {
  const [{ user, workspaceId, listener, hasChats, sentToYou }, query] = await Promise.all([
    requireInbox(),
    searchParams,
  ]);
  const { show: asked, page } = viewSchema.parse(query);
  const parts = PARTS.filter((part) => (part === "sent" ? sentToYou === "on" : hasChats));
  // The address alone means the messages, as in every notification about one.
  const show = parts.find((part) => part === asked) ?? (hasChats ? "messages" : "sent");
  const who: ChatReader = { userId: user.id, workspaceId };
  const hasFeed = listener?.open ?? false;
  // Without any pool, there are no tracks to write from.
  const hasTracks = hasFeed || (listener?.inPrivatePools ?? false);
  const none = !hasTracks
    ? "noneYet"
    : hasFeed && workspaceId !== null
      ? "noneArtist"
      : "noneListener";
  const [t, tSettings, count, emailIsOn] = await Promise.all([
    getTranslations("pool.inbox"),
    getTranslations("pool.settings"),
    countNew(who),
    inboxEmailIsOn(user.id),
  ]);
  return (
    <>
      <RefreshOnReturn />
      {parts.length > 1 ? (
        <nav aria-label={t("parts")}>
          <ul className="flex gap-2">
            {parts.map((part) => (
              <li key={part} className="min-w-0 flex-1">
                <Link
                  href={addressOf(part)}
                  aria-current={show === part ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 flex-wrap items-center justify-center gap-2 border-b-2 py-2 font-pixel focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                    show === part
                      ? "border-primary-ink"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(part)}
                  {part === "sent" ? null : <InboxBadge count={count} parts={[part]} />}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {show === "sent" && workspaceId !== null ? (
        <Sent user={user} workspaceId={workspaceId} page={page} />
      ) : show === "messages" ? (
        <Messages who={who} page={page} none={none} />
      ) : (
        <>
          {page === 1 ? <FollowNews page={count} /> : null}
          <Notifications user={user} page={page} hasFeed={hasFeed} />
        </>
      )}
      {sentToYou === "plan" ? <PlanLine /> : null}
      {hasChats && systemMailEnabled() ? <EmailSwitch isOn={emailIsOn} /> : null}
      {/* Listeners have it in their settings, which an artist without a listener side cannot open. */}
      {listener?.profile ? null : (
        <a
          href="/pool/my-data"
          download
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          {tSettings("download")}
        </a>
      )}
    </>
  );
}

/** The promos that artists sent to this account's address (ADR-0011). */
async function Sent({
  user,
  workspaceId,
  page,
}: {
  user: InboxOwner["user"];
  workspaceId: string;
  page: number;
}) {
  const now = new Date();
  const [t, { promos, hasMore }] = await Promise.all([
    getTranslations("pool.sent"),
    listSentPromos({ userId: user.id, workspaceId }, page, now),
  ]);
  const email = () => <bdi className="text-foreground">{user.email}</bdi>;
  if (!user.emailVerified) return <p className="max-w-xl">{t("unconfirmed")}</p>;
  if (promos.length === 0) {
    return (
      <>
        <p className="max-w-xl wrap-anywhere text-muted-foreground">{t.rich("none", { email })}</p>
        <Pages show="sent" page={page} hasMore={hasMore} />
      </>
    );
  }
  return (
    <>
      <p className="max-w-xl wrap-anywhere text-muted-foreground">{t.rich("intro", { email })}</p>
      <SentList
        promos={promos.map((promo) => ({
          ...promo,
          daysLeft: Math.ceil((promo.expiresAt.getTime() - now.getTime()) / DAY_MS),
        }))}
      />
      <Pages show="sent" page={page} hasMore={hasMore} />
      <p className="max-w-xl text-sm text-muted-foreground">{t("closing")}</p>
    </>
  );
}

/** Says nothing about promos that wait for them. */
async function PlanLine() {
  const t = await getTranslations("pool.sent");
  return (
    <p className="max-w-xl text-sm text-muted-foreground">
      {t("plan")}{" "}
      <Link href="/settings/plan" className="tap-room underline underline-offset-4">
        {t("plans")}
      </Link>
    </p>
  );
}

async function Messages({
  who,
  page,
  none,
}: {
  who: ChatReader;
  page: number;
  /** What to say without any. */
  none: "noneYet" | "noneListener" | "noneArtist";
}) {
  const [t, { chats, hasMore }] = await Promise.all([
    getTranslations("pool.inbox"),
    listChats(who, page),
  ]);
  return (
    <>
      <AutoRefresh active intervalMs={30_000} />
      {chats.length === 0 ? (
        <p className="max-w-xl text-muted-foreground">{t(none)}</p>
      ) : (
        <ul aria-label={t("messages")} className="flex flex-col divide-y">
          {chats.map((chat) => (
            <ChatRow key={chat.id} chat={chat} />
          ))}
        </ul>
      )}
      <Pages show="messages" page={page} hasMore={hasMore} />
    </>
  );
}

async function ChatRow({ chat }: { chat: ChatSummary }) {
  const [t, tChat, tRoles] = await Promise.all([
    getTranslations("pool.inbox"),
    getTranslations("pool.chat"),
    getTranslations("pool.roles"),
  ]);
  const { last } = chat;
  const name = chat.name ?? tChat("someArtist");
  return (
    <li>
      <Link
        href={`/pool/inbox/${chat.id}`}
        className="flex items-start gap-3 py-4 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span aria-hidden>
          <ArtistAvatar name={name} pictureId={null} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0 wrap-anywhere">
              <bdi className="font-medium">{name}</bdi>{" "}
              <span className="text-sm text-muted-foreground">
                {chat.role ? tRoles(chat.role) : tChat("artist")}
              </span>
            </span>
            <DeviceTime at={chat.at} className="text-xs text-muted-foreground" />
          </span>
          <span className="flex items-center gap-3">
            <span
              className={cn(
                "line-clamp-1 min-w-0 flex-1 text-sm wrap-anywhere",
                chat.unread === 0 && "text-muted-foreground",
              )}
            >
              {last === null ? (
                t(chat.side === "artist" ? "onlyAddress" : "onlyYourAddress")
              ) : last.text === null ? (
                tChat("deleted")
              ) : last.asksDownload ? (
                last.text === "" ? (
                  t(last.from === chat.side ? "youAsked" : "asks")
                ) : (
                  t.rich(last.from === chat.side ? "youAskedWith" : "asksWith", {
                    text: () => <bdi>{last.text}</bdi>,
                  })
                )
              ) : last.from === chat.side ? (
                t.rich("you", { text: () => <bdi>{last.text}</bdi> })
              ) : (
                <bdi>{last.text}</bdi>
              )}
            </span>
            {chat.blocked ? (
              <span className="text-xs text-muted-foreground">{t("ended")}</span>
            ) : null}
            <NewCount value={chat.unread} />
          </span>
        </span>
      </Link>
    </li>
  );
}

async function Notifications({
  user,
  page,
  hasFeed,
}: {
  user: InboxOwner["user"];
  page: number;
  hasFeed: boolean;
}) {
  const [t, { news, hasMore }, isOpen] = await Promise.all([
    getTranslations("pool.inbox"),
    listNews(user.id, page),
    poolIsThereFor(user),
  ]);
  if (news.length === 0) {
    return <p className="text-muted-foreground">{t(hasFeed ? "noneNew" : "nothingNew")}</p>;
  }
  return (
    <>
      <NewsList news={news} isOpen={isOpen} />
      <Pages show="notifications" page={page} hasMore={hasMore} />
    </>
  );
}

async function Pages({ show, page, hasMore }: { show: Part; page: number; hasMore: boolean }) {
  const t = await getTranslations("pool.browse");
  if (page === 1 && !hasMore) return null;
  const to = (other: number, label: string) => (
    <Link href={addressOf(show, other)} className={buttonVariants({ variant: "outline" })}>
      {label}
    </Link>
  );
  return (
    <nav aria-label={t("pages")} className="flex flex-wrap gap-3">
      {page > 1 ? to(page - 1, t("previous")) : null}
      {hasMore ? to(page + 1, t("next")) : null}
    </nav>
  );
}
