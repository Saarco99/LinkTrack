import Link from "next/link";
import { io } from "next/cache";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { AddToHomeCard } from "@/components/add-to-home/add-to-home";
import { ArtistAvatar } from "@/components/artist-avatar";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireMember } from "@/server/auth/session";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import {
  getHomeSummary,
  listLatestActivity,
  listReleaseDayReminders,
  type ReleaseDayReminder,
} from "@/server/repositories/home";
import { getSampleDataStatus } from "@/server/repositories/sample-data";
import { marksAreOn } from "@/server/services/marked-downloads";
import { SampleBadge } from "../sample-data/sample-badge";
import { SampleDataCard } from "../sample-data/sample-data-card";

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
      listReleaseDayReminders(membership.workspaceId, new Date()),
    ]);
  // The artist name from the profile is the one the artist chose to be called.
  const name = profile?.displayName ?? user.name;

  const campaignHref = summary.latestCampaignId
    ? `/campaigns/${summary.latestCampaignId}`
    : "/campaigns/new";
  const steps = [
    { key: "track", href: "/tracks/new", done: summary.realTracks > 0 },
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

  const stats: {
    key: string;
    value: number;
    href: string;
    icon: PixelIconName;
    tone: "primary" | "signal" | "success";
  }[] = [
    { key: "tracks", value: summary.tracks, href: "/tracks", icon: "disc", tone: "primary" },
    { key: "contacts", value: summary.contacts, href: "/contacts", icon: "users", tone: "signal" },
    {
      key: "awaiting",
      value: summary.awaitingApproval,
      href: "/campaigns",
      icon: "inbox",
      tone: "primary",
    },
    {
      key: "listeners",
      value: summary.listeners,
      href: "/campaigns",
      icon: "headphones",
      tone: "success",
    },
  ];

  return (
    <>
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
          <Link href="/campaigns/new" className={buttonVariants()}>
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
            {steps.map((step) => (
              <li key={step.key} className="flex items-center gap-3 py-3">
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
                <span className={cn("flex-1", step.done && "text-muted-foreground line-through")}>
                  {t(`setup.steps.${step.key}`)}
                  <span className="sr-only">
                    {" "}
                    ({step.done ? t("setup.done") : t("setup.todo")})
                  </span>
                </span>
                {step.done ? null : (
                  <Link
                    href={step.href}
                    className="inline-flex min-h-11 items-center text-end text-sm font-medium text-primary underline-offset-4 hover:underline"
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
                {t("queue.count", { count: summary.awaitingManual })}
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

      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(({ key, value, href, icon, tone }) => (
          <li key={key}>
            <Link
              href={href}
              className="pop-hover flex h-full flex-col gap-3 pixel-box border bg-card p-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="flex items-center justify-between gap-2">
                <PixelIcon
                  name={icon}
                  className={cn("size-5", {
                    "text-primary": tone === "primary",
                    "text-signal": tone === "signal",
                    "text-success": tone === "success",
                  })}
                />
                {summary.isSample ? <SampleBadge /> : null}
              </span>
              <span className="font-pixel text-4xl">{value}</span>
              <span className="text-sm text-muted-foreground">
                {t(`stats.${key as "tracks"}`, { count: value })}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {/* Phones only: the sidebar has this entry, and the tab bar has no room. */}
      {marks ? (
        <Link
          href="/leaks"
          className="pop-hover flex items-center gap-3 pixel-box border bg-card p-4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:hidden"
        >
          <PixelIcon name="search" className="size-5 text-signal" />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="font-pixel">{t("leaks.title")}</span>
            <span className="text-sm text-muted-foreground">{t("leaks.body")}</span>
          </span>
        </Link>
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
