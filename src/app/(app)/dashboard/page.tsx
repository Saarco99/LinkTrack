import Link from "next/link";
import { io } from "next/cache";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { AddToHomeCard } from "@/components/add-to-home/add-to-home";
import { ArtistAvatar } from "@/components/artist-avatar";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { ByHandLine } from "@/components/by-hand-line";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireMember } from "@/server/auth/session";
import { isNowSquare, type HomeSquareKey } from "@/server/domain/home-squares";
import { setupStepStates } from "@/server/domain/setup-steps";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import {
  getHomeState,
  getHomeSummary,
  listLatestActivity,
  listReleaseDayReminders,
  type HomeSummary,
  type ReleaseDayReminder,
} from "@/server/repositories/home";
import { getSampleDataStatus } from "@/server/repositories/sample-data";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { getHomeSquares } from "@/server/services/home-squares";
import { marksAreOn } from "@/server/services/marked-downloads";
import { SampleBadge } from "../sample-data/sample-badge";
import { SampleDataCard } from "../sample-data/sample-data-card";
import { FollowHome } from "./follow-home";
import { SquareControls } from "./square-controls";

export default async function HomePage() {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <Home />
    </Suspense>
  );
}

async function Home() {
  const { user, membership } = await requireMember();
  // Release day reminders depend on today's date in the artist's zone.
  await io();
  const now = new Date();
  const timeZone = await getWorkspaceTimeZone(membership.workspaceId);
  // Before the rest: what happens meanwhile is then seen with the next question.
  const state = await getHomeState(membership.workspaceId, timeZone, now);
  const [summary, profile, pictureId, activity, sampleData, marks, t, format, releaseDay] =
    await Promise.all([
      getHomeSummary(membership.workspaceId),
      getArtistProfile(membership.workspaceId),
      getArtistPictureId(membership.workspaceId),
      listLatestActivity(membership.workspaceId),
      getSampleDataStatus(membership.workspaceId),
      marksAreOn(),
      getTranslations("dashboard"),
      getFormatter(),
      listReleaseDayReminders(membership.workspaceId, now),
    ]);
  // The artist name from the profile is the one the artist chose to be called.
  const name = profile?.displayName ?? user.name;

  const campaignHref = summary.latestCampaignId
    ? `/campaigns/${summary.latestCampaignId}`
    : "/campaigns/new";
  const steps = [
    {
      // Added without audio, the step stays open and leads to the track instead.
      key: summary.realTracks > 0 && summary.readyTracks === 0 ? "audio" : "track",
      href: summary.realTracks > 0 ? "/tracks" : "/tracks/new",
      done: summary.readyTracks > 0,
    },
    { key: "email", href: "/settings/email", done: summary.hasEmailAccount },
    { key: "contacts", href: "/contacts/new", done: summary.realContacts > 0 },
    {
      key: "write",
      href: summary.latestCampaignId ? `${campaignHref}/message` : campaignHref,
      done: summary.hasWrittenMessage,
    },
    {
      key: "send",
      href: summary.latestCampaignId ? `${campaignHref}/review` : campaignHref,
      done: false,
    },
  ] as const;
  const doneCount = steps.filter((step) => step.done).length;
  // Messages wait to be sent by hand: their card below is the next step then.
  const queueIsNext = summary.awaitingManual > 0;
  const stepStates = setupStepStates(steps).map((step) => ({
    ...step,
    isNext: step.state === "next" && !queueIsNext,
  }));

  return (
    <>
      <FollowHome page={{ state, at: now.getTime() }} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <ArtistAvatar name={name} pictureId={pictureId} size="lg" className="max-sm:size-12" />
          <PageTitle tagline="dashboard" size="lg">
            {t("greeting", { name })}
            <span aria-hidden className="animate-cursor neon-text text-success">
              _
            </span>
          </PageTitle>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/tracks/new" className={buttonVariants({ variant: "secondary" })}>
            <PixelIcon name="plus" />
            {t("newTrack")}
          </Link>
          {/* Until something was sent, the next step below has the orange button. */}
          <Link
            href="/campaigns/new"
            className={buttonVariants({
              variant: summary.hasSentMessage ? "default" : "secondary",
            })}
          >
            <PixelIcon name="send" />
            {t("sendTrack")}
          </Link>
        </div>
      </div>

      {/* A new artist sees the next step first, before a row of zeros. */}
      {!summary.hasSentMessage ? (
        <section
          aria-labelledby="setup-heading"
          className="flex flex-col gap-4 pixel-box border bg-card p-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="setup-heading" className="font-pixel text-xl">
              {t("setup.heading")}
            </h2>
            <p className="font-pixel text-sm text-signal">
              {t("setup.progress", { done: doneCount, total: steps.length })}
            </p>
          </div>
          <LedMeter value={doneCount} max={steps.length} />
          <ol className="flex flex-col divide-y divide-border">
            {stepStates.map((step) => (
              <li
                key={step.key}
                aria-current={step.isNext ? "step" : undefined}
                className="flex items-center gap-3 py-3"
              >
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-md border",
                    step.done
                      ? "border-success bg-success text-neutral-950"
                      : "border-border text-transparent",
                  )}
                >
                  <PixelIcon name="check" />
                </span>
                <span
                  className={cn(
                    "flex-1",
                    !step.isNext && "text-muted-foreground",
                    step.done && "line-through",
                  )}
                >
                  {t(`setup.steps.${step.key}`)}
                  <span className="sr-only">
                    {" "}
                    ({t(step.done ? "setup.done" : step.isNext ? "setup.next" : "setup.todo")})
                  </span>
                </span>
                {step.done ? null : step.waitsFor ? (
                  <span className="inline-flex min-h-11 max-w-[45%] items-center text-end text-sm text-muted-foreground">
                    {t("setup.waitsFor", { step: t(`setup.steps.${step.waitsFor}`) })}
                  </span>
                ) : (
                  <Link
                    href={step.href}
                    className={
                      step.isNext
                        ? buttonVariants()
                        : "inline-flex min-h-11 items-center text-end text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
                    }
                  >
                    {t(`setup.actions.${step.key}`)}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {sampleData.canAdd && !summary.hasSentMessage ? <SampleDataCard /> : null}

      {summary.awaitingManual > 0 ? (
        <section
          aria-labelledby="send-by-hand-heading"
          className="flex flex-wrap items-center justify-between gap-3 pixel-box border border-signal bg-card p-4"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden
              className="grid min-w-9 place-items-center rounded-md bg-signal px-2 py-1 font-pixel text-lg text-signal-foreground"
            >
              {summary.awaitingManual}
            </span>
            <div className="min-w-0">
              <h2 id="send-by-hand-heading" className="font-pixel text-lg">
                {t("queue.heading")}
              </h2>
              <p className="text-sm text-muted-foreground">
                <ByHandLine count={summary.awaitingManual} channels={summary.awaitingChannels} />
              </p>
            </div>
          </div>
          <Link href="/sent/queue" className={buttonVariants()}>
            {t("queue.open")}
          </Link>
        </section>
      ) : null}

      {releaseDay.map((reminder) => (
        <ReleaseDayCard key={reminder.trackId} reminder={reminder} />
      ))}

      <AddToHomeCard />

      <Squares workspaceId={membership.workspaceId} userId={user.id} summary={summary} now={now} />

      {marks ? (
        <PhoneEntry href="/leaks" icon="search" title={t("leaks.title")} body={t("leaks.body")} />
      ) : null}

      {activity.length > 0 ? (
        <section aria-labelledby="latest-activity-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="latest-activity-heading" className="font-pixel text-xl">
              {t("activity.heading")}
            </h2>
            <Link
              href="/sent"
              className="inline-flex min-h-11 items-center text-sm text-primary hover:underline"
            >
              {t("activity.viewAll")}
            </Link>
          </div>
          <ol className="flex flex-col divide-y divide-border pixel-box border bg-card px-4">
            {activity.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/sent#${item.messageId}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {/* On a phone the badge would squeeze the name, and a cut-off line
                      hides what happened: both wrap instead. */}
                  <span
                    className={cn(
                      "min-w-0 flex-1 sm:truncate",
                      item.isSample && "max-sm:basis-full",
                    )}
                  >
                    <span className="font-medium">
                      {item.contactName ?? t("activity.unknownContact")}
                    </span>
                    <span className="text-muted-foreground">
                      {" "}
                      {item.releaseTrackTitle === undefined
                        ? t(`activity.types.${item.type}`)
                        : t("activity.playedTrack", { track: item.releaseTrackTitle })}{" "}
                      · {item.trackTitle}
                    </span>
                  </span>
                  {item.isSample ? <SampleBadge /> : null}
                  <time className="text-xs text-muted-foreground max-sm:basis-full">
                    {format.dateTime(item.happenedAt, {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone,
                    })}
                  </time>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {sampleData.canAdd && summary.hasSentMessage ? <SampleDataCard /> : null}
    </>
  );
}

const SQUARE_LOOK: Record<
  HomeSquareKey,
  { href: string; icon: PixelIconName; tone: "text-primary" | "text-signal" | "text-success" }
> = {
  sent: { href: "/sent?state=sent", icon: "send", tone: "text-primary" },
  opened: { href: "/sent", icon: "mail", tone: "text-signal" },
  played: { href: "/sent?result=played", icon: "headphones", tone: "text-success" },
  feedback: { href: "/sent", icon: "check", tone: "text-signal" },
  replied: { href: "/sent?result=replied", icon: "user", tone: "text-signal" },
  downloaded: { href: "/sent", icon: "down", tone: "text-success" },
  tracks: { href: "/tracks", icon: "disc", tone: "text-primary" },
  contacts: { href: "/contacts", icon: "users", tone: "text-signal" },
  awaiting: { href: "/campaigns", icon: "inbox", tone: "text-primary" },
};

/** The four squares this member chose, each saying which dates it covers. */
async function Squares({
  workspaceId,
  userId,
  summary,
  now,
}: {
  workspaceId: string;
  userId: string;
  summary: HomeSummary;
  now: Date;
}) {
  const [{ choice, values, timeZone }, t, format] = await Promise.all([
    getHomeSquares(workspaceId, userId, summary, now),
    getTranslations("dashboard"),
    getFormatter(),
  ]);
  const { period } = choice;
  // A chosen day is a calendar date: it is shown as written, in any zone.
  const day = (date: string) =>
    format.dateTime(new Date(`${date}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const fullDay = (moment: Date) => format.dateTime(moment, { dateStyle: "long", timeZone });
  const today = fullDay(now);
  const since = choice.since ? fullDay(choice.since) : null;
  const covers =
    period.kind === "today"
      ? t("squares.periods.today", { date: today })
      : period.kind === "since"
        ? t("squares.covers.since", { date: since ?? "" })
        : period.kind === "custom"
          ? period.to === null
            ? t("squares.covers.since", { date: day(period.from) })
            : t("squares.covers.between", { from: day(period.from), to: day(period.to) })
          : t(`squares.periods.${period.kind}`);

  return (
    <section aria-labelledby="squares-heading" className="flex flex-col gap-3">
      <h2 id="squares-heading" className="sr-only">
        {t("squares.heading")}
      </h2>
      {/* Before there is any number, there is nothing to pick dates or squares for. */}
      {summary.hasSentMessage || summary.isSample ? (
        <SquareControls
          squares={choice.squares}
          period={period.kind}
          today={today}
          since={since}
          from={choice.from}
          to={choice.to}
        />
      ) : null}
      <ul aria-labelledby="squares-heading" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {values.map(({ key, value }) => {
          const { href, icon, tone } = SQUARE_LOOK[key];
          return (
            <li key={key}>
              <Link
                href={href}
                className="pop-hover flex h-full flex-col gap-3 pixel-box border bg-card p-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <span className="flex items-center justify-between gap-2">
                  <PixelIcon name={icon} className={cn("size-5", tone)} />
                  {summary.isSample ? <SampleBadge /> : null}
                </span>
                <span className="font-pixel text-4xl">{format.number(value)}</span>
                <span className="text-sm text-muted-foreground">
                  {t(`stats.${key}`, { count: value })}
                </span>
                <span className="mt-auto text-xs text-muted-foreground">
                  {isNowSquare(key) ? t("squares.covers.now") : covers}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Phones only: the sidebar has this page, and the tab bar has no room. */
function PhoneEntry({
  href,
  icon,
  title,
  body,
}: {
  href: "/leaks";
  icon: PixelIconName;
  title: string;
  body: string;
}) {
  return (
    <Link
      href={href}
      className="pop-hover flex items-center gap-3 pixel-box border bg-card p-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:hidden"
    >
      <PixelIcon name={icon} className="size-5 shrink-0 text-signal" />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="font-pixel">{title}</span>
        <span className="text-sm text-muted-foreground">{body}</span>
      </span>
    </Link>
  );
}

/** A progress bar of square LED cells, lit from the left. */
function LedMeter({ value, max }: { value: number; max: number }) {
  const cells = 40;
  const lit = Math.round((value / max) * cells);
  return (
    <div aria-hidden className="grid grid-cols-[repeat(40,minmax(0,1fr))] gap-[3px]">
      {Array.from({ length: cells }, (_, index) => (
        <span
          key={index}
          className={cn("aspect-square rounded-[1px]", index < lit ? "bg-success" : "bg-secondary")}
        />
      ))}
    </div>
  );
}

/** "Night Drive is out today" or "comes out today": a pointer, never a send. */
async function ReleaseDayCard({ reminder }: { reminder: ReleaseDayReminder }) {
  const t = await getTranslations("dashboard.releaseDay");
  const id = `release-day-${reminder.trackId}`;
  const [text, href, action] =
    reminder.kind === "set_up"
      ? [
          t("setUp", { track: reminder.title }),
          `/tracks/${reminder.trackId}/release-day`,
          t("setUpAction"),
        ]
      : reminder.thanksCampaignId
        ? [
            t("outWithThanks", { track: reminder.title }),
            `/campaigns/${reminder.thanksCampaignId}`,
            t("review"),
          ]
        : [t("out", { track: reminder.title }), `/tracks/${reminder.trackId}`, t("openTrack")];
  return (
    <section
      aria-labelledby={id}
      className="flex flex-wrap items-center justify-between gap-3 pixel-box border border-primary bg-card p-4"
    >
      <div className="min-w-0">
        <h2 id={id} className="font-pixel text-lg">
          {t("heading")}
        </h2>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      <Link href={href} className={buttonVariants()}>
        {action}
      </Link>
    </section>
  );
}
