import { getFormatter, getTranslations } from "next-intl/server";
import { Disclosure } from "@/components/disclosure";
import { FeedbackWords } from "@/components/tracking/feedback-words";
import { OwnAnswers } from "@/components/tracking/own-answers";
import { WarmBadge } from "@/components/warm-badge";
import type { Warmth } from "@/server/domain/contacts/warmth";
import type { CatalogTimelineEntry } from "@/server/repositories/catalog-results";
import type { ContactTimelineEntry } from "@/server/repositories/contact-timeline";

type ShownEntry =
  | { source: "campaign"; entry: ContactTimelineEntry }
  | { source: "catalog"; entry: CatalogTimelineEntry }
  | { source: "optOut"; entry: { happenedAt: Date } };

/**
 * Whether there is history with this person and what happened last, readable at
 * a glance. Every single entry is one press away.
 */
export async function ContactHistory({
  lastContactedAt,
  warmth,
  campaignItems,
  catalogItems,
  optedOutAt,
}: {
  lastContactedAt: Date | null;
  warmth: Warmth;
  campaignItems: readonly ContactTimelineEntry[];
  catalogItems: readonly CatalogTimelineEntry[];
  /** When they asked not to get messages; not for someone who shares an address with them. */
  optedOutAt: Date | null;
}) {
  const items: ShownEntry[] = [
    ...campaignItems.map((entry) => ({ source: "campaign" as const, entry })),
    ...catalogItems.map((entry) => ({ source: "catalog" as const, entry })),
    ...(optedOutAt ? [{ source: "optOut" as const, entry: { happenedAt: optedOutAt } }] : []),
  ].sort((a, b) => b.entry.happenedAt.getTime() - a.entry.happenedAt.getTime());
  const [t, tChannels, tBounces, format] = await Promise.all([
    getTranslations("contacts.history"),
    getTranslations("sent.channels"),
    getTranslations("bounces.short"),
    getFormatter(),
  ]);
  const catalogLabel = (item: CatalogTimelineEntry): string => {
    switch (item.kind) {
      case "opened":
      case "played":
      case "downloaded":
        return t(`catalog.${item.kind}`);
      case "listen_depth":
        return item.depthPercent === 100
          ? t("catalog.listenedToEnd")
          : t("catalog.listenDepth", { percent: item.depthPercent });
      case "answered":
        return t(`catalog.answered.${item.willPlay}`);
    }
  };
  const timelineLabel = (item: ContactTimelineEntry): string => {
    switch (item.kind) {
      case "message_state":
        return t(`states.${item.state}`);
      case "opened":
      case "played":
      case "downloaded":
      case "replied":
        return t(item.kind);
      case "went_to_soundcloud":
        return t("wentToSoundCloud");
      case "release_link":
        return t("openedReleaseLink", { store: item.store });
      case "listen_depth":
        return item.depthPercent === 100
          ? t("listenedToEnd")
          : t("listenDepth", { percent: item.depthPercent });
      case "bounced":
        return t("bounced", { reason: tBounces(item.reason) });
      case "feedback":
        return item.rating === null
          ? t("feedback")
          : t("feedbackWithRating", { rating: item.rating });
    }
  };
  const labelOf = (shown: ShownEntry) => {
    switch (shown.source) {
      case "campaign":
        return timelineLabel(shown.entry);
      case "catalog":
        return catalogLabel(shown.entry);
      case "optOut":
        return t("optedOut");
    }
  };
  const optOutEntry = (happenedAt: Date) => (
    <li
      key="opt-out"
      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
    >
      <p className="min-w-0 flex-1 font-medium text-destructive">{t("optedOut")}</p>
      <time className="text-xs text-muted-foreground">
        {format.dateTime(happenedAt, { dateStyle: "medium", timeStyle: "short" })}
      </time>
    </li>
  );
  const catalogEntry = (item: CatalogTimelineEntry) => (
    <li
      key={item.id}
      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium">{catalogLabel(item)}</p>
        <p className="text-xs text-muted-foreground">
          {t("catalog.source")}
          {item.trackName ? ` · ${item.trackName}` : ""}
        </p>
      </div>
      <time className="text-xs text-muted-foreground">
        {format.dateTime(item.happenedAt, { dateStyle: "medium", timeStyle: "short" })}
      </time>
    </li>
  );
  const campaignEntry = (item: ContactTimelineEntry) => (
    <li
      key={item.id}
      className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
    >
      <div className="min-w-0 flex-1">
        <p className={item.kind === "bounced" ? "font-medium text-destructive" : "font-medium"}>
          {timelineLabel(item)}
        </p>
        <p className="text-xs text-muted-foreground">
          {item.campaignName} · {item.trackTitle}
          {item.releaseTrackTitle ? `: ${item.releaseTrackTitle}` : ""} · {tChannels(item.channel)}
        </p>
        {item.kind === "feedback" ? (
          <>
            <OwnAnswers answers={item.ownAnswers} />
            <FeedbackWords
              comment={item.comment}
              commentQuestion={item.commentQuestion}
              preferredVersion={item.preferredVersion}
            />
          </>
        ) : null}
        {item.kind === "feedback" && item.favoriteTitle ? (
          <p className="text-sm text-muted-foreground">
            {t("favorite", { track: item.favoriteTitle })}
          </p>
        ) : null}
        {item.kind !== "feedback" ? null : item.trackAnswers.length > 0 ? (
          <ul className="text-sm text-muted-foreground">
            {item.trackAnswers.map((answer, index) => (
              <li key={index}>{t(`trackWillPlay.${answer.willPlay}`, { track: answer.title })}</li>
            ))}
          </ul>
        ) : item.willPlay ? (
          <p className="text-sm text-muted-foreground">{t(`willPlay.${item.willPlay}`)}</p>
        ) : null}
        {item.kind === "replied" && item.snippet ? (
          <blockquote className="mt-1 text-sm text-muted-foreground">“{item.snippet}”</blockquote>
        ) : null}
      </div>
      <time className="text-xs text-muted-foreground">
        {format.dateTime(item.happenedAt, {
          dateStyle: "medium",
          timeStyle: "short",
        })}
      </time>
    </li>
  );
  const latest = items.find(isFromThem);
  const bounce = lastEmailBounce(campaignItems);
  const lastMessageAt = lastContactedAt ?? newestSent(campaignItems);
  const nothingYet = items.length === 0 && lastMessageAt === null && warmth.sent === 0;
  return (
    <section aria-labelledby="contact-history-heading" className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 id="contact-history-heading" className="font-pixel text-xl">
          {t("heading")}
        </h2>
        {warmth.warm ? <WarmBadge /> : null}
      </div>
      {nothingYet ? (
        <p className="pixel-box border bg-card p-4 text-sm text-muted-foreground">{t("none")}</p>
      ) : (
        <>
          <dl className="grid gap-4 pixel-box border bg-card p-4 sm:grid-cols-3">
            <Fact
              label={t("lastMessage")}
              detail={
                bounce ? (
                  <span className="text-destructive">
                    {t("bounced", { reason: tBounces(bounce.reason) })}
                  </span>
                ) : null
              }
            >
              {lastMessageAt
                ? format.dateTime(lastMessageAt, { dateStyle: "medium" })
                : // Opened all the same: sent by hand and never marked as sent.
                  t(warmth.sent > 0 ? "notMarkedSent" : "nothingSent")}
            </Fact>
            <Fact
              label={t("promos")}
              detail={
                warmth.sent > 0
                  ? t("promosDetail", { opened: warmth.opened, finished: warmth.finished })
                  : null
              }
            >
              {t("promosSent", { count: warmth.sent })}
            </Fact>
            <Fact
              label={t("latest")}
              detail={
                latest
                  ? `${sourceOf(latest, t("catalog.source"))} · ${format.dateTime(
                      latest.entry.happenedAt,
                      { dateStyle: "medium" },
                    )}`
                  : null
              }
            >
              {latest ? labelOf(latest) : t("noResponse")}
            </Fact>
          </dl>
          {items.length > 0 ? (
            <Disclosure
              heading={<h3 className="font-pixel text-lg">{t("activity")}</h3>}
              note={t("entries", { count: items.length })}
            >
              <ol aria-label={t("activity")} className="flex flex-col divide-y divide-border">
                {items.map((shown) =>
                  shown.source === "catalog"
                    ? catalogEntry(shown.entry)
                    : shown.source === "campaign"
                      ? campaignEntry(shown.entry)
                      : optOutEntry(shown.entry.happenedAt),
                )}
              </ol>
            </Disclosure>
          ) : null}
        </>
      )}
    </section>
  );
}

/** The same date from the activity, for a contact that has none of its own. */
function newestSent(items: readonly ContactTimelineEntry[]): Date | null {
  const sent = items.find((item) => item.kind === "message_state" && item.state === "sent");
  return sent?.happenedAt ?? null;
}

/** The bounce of the last message, unless something else went out by another way. */
function lastEmailBounce(items: readonly ContactTimelineEntry[]) {
  const bounce = items.find((item) => item.kind === "bounced");
  if (bounce?.kind !== "bounced") return null;
  const sent = items.find((item) => item.kind === "message_state" && item.state === "sent");
  if (!sent) return bounce;
  return sent.channel === "email" && sent.happenedAt <= bounce.happenedAt ? bounce : null;
}

type HeardEntry = Exclude<ShownEntry, { source: "optOut" }>;

/**
 * What the person did with the music, not what LinkTrack or the artist did
 * with a message. An opt-out has its own line at the top of the page.
 */
function isFromThem(shown: ShownEntry): shown is HeardEntry {
  if (shown.source === "optOut") return false;
  return (
    shown.source === "catalog" ||
    (shown.entry.kind !== "message_state" && shown.entry.kind !== "bounced")
  );
}

function sourceOf({ source, entry }: HeardEntry, catalogName: string): string {
  if (source === "catalog") return entry.trackName ?? catalogName;
  return entry.releaseTrackTitle ?? entry.trackTitle;
}

function Fact({
  label,
  detail = null,
  children,
}: {
  label: string;
  detail?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">
        <span className="font-medium">{children}</span>
        {detail ? <span className="block text-sm text-muted-foreground">{detail}</span> : null}
      </dd>
    </div>
  );
}
