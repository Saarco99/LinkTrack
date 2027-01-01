import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { env } from "@/lib/env";
import { cn } from "@/lib/utils";
import { requireAdmin } from "@/server/auth/admin";
import { LOADS_KEPT_DAYS } from "@/server/domain/pool-full-track";
import { hasPoolTesters } from "@/server/repositories/pool-testers";
import { listReportedMessages, type ReportedMessage } from "@/server/services/pool-message-reports";
import { listReportedTracks, type ReportedTrack } from "@/server/services/pool-reports";
import { listHeavyLoaders } from "@/server/services/pool-sound";
import {
  deleteMessageAction,
  keepMessageAction,
  keepInPoolAction,
  putBackInPoolAction,
  removeFromPoolAction,
} from "./actions";
import { ReasonForm } from "./reason-form";
import { PoolTesters } from "./testers";

const VIEWS = ["waiting", "decided", "testers"] as const;
const viewSchema = z.object({
  show: z.enum(VIEWS).catch("waiting"),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});
type View = z.output<typeof viewSchema>;

function href({ show, page }: View): string {
  const params = new URLSearchParams();
  if (show !== "waiting") params.set("show", show);
  if (page > 1) params.set("page", String(page));
  return params.size > 0 ? `/admin/pool?${params}` : "/admin/pool";
}

export const instant = false;

export default async function AdminPoolPage({ searchParams }: PageProps<"/admin/pool">) {
  await requireAdmin();
  const view = viewSchema.parse(await searchParams);
  const inUse = env().POOL_MODE === "testers";
  // Addresses that an admin added stay within reach after the pool opened.
  const showTesters = inUse || (await hasPoolTesters());
  if (view.show === "testers" && showTesters) {
    return (
      <PoolTesters inUse={inUse}>
        <ViewLinks current="testers" showTesters />
      </PoolTesters>
    );
  }
  const show = view.show === "decided" ? "decided" : "waiting";
  const waiting = show === "waiting";
  const [t, { tracks, ...moreTracks }, { messages, ...moreMessages }, loaders] = await Promise.all([
    getTranslations("admin.pool"),
    listReportedTracks({ waiting, page: view.page }),
    listReportedMessages({ waiting, page: view.page }),
    waiting && view.page === 1 ? listHeavyLoaders() : [],
  ]);
  const hasMore = moreTracks.hasMore || moreMessages.hasMore;
  return (
    <section aria-labelledby="pool-reports-heading" className="flex flex-col gap-4">
      <h2 id="pool-reports-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t("explain")}</p>
      <ViewLinks current={show} showTesters={showTesters} />
      {/* Read out again after a decision, when the card of the track goes away. */}
      <p role="status" className="text-muted-foreground">
        {tracks.length + messages.length > 0
          ? t("onThisPage", { count: tracks.length + messages.length })
          : t(waiting ? "noneWaiting" : "noneDecided")}
      </p>
      {tracks.length === 0 ? null : (
        <ul className="flex flex-col gap-4">
          {tracks.map((track) => (
            <li key={track.trackId}>
              <Reported track={track} />
            </li>
          ))}
        </ul>
      )}
      {messages.length === 0 ? null : (
        <>
          <h3 className="font-pixel text-lg">{t("messages")}</h3>
          <ul className="flex flex-col gap-4">
            {messages.map((message) => (
              <li key={message.id}>
                <ReportedMessageCard report={message} />
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex gap-2">
        {view.page > 1 ? (
          <Link
            href={href({ show, page: view.page - 1 })}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("previous")}
          </Link>
        ) : null}
        {hasMore ? (
          <Link
            href={href({ show, page: view.page + 1 })}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("next")}
          </Link>
        ) : null}
      </div>
      {loaders.length === 0 ? null : (
        <>
          <h3 className="font-pixel text-lg">{t("loaders")}</h3>
          <p className="max-w-prose text-sm text-muted-foreground">
            {t("loadersExplain", { days: LOADS_KEPT_DAYS })}
          </p>
          <ul className="flex flex-col gap-3">
            {loaders.map(({ userId, email, tracks: loaded, played }) => (
              <li key={userId} className="min-w-0 border-s-2 ps-3 text-sm">
                <Link
                  href={`/admin/users/${userId}`}
                  className="wrap-anywhere underline underline-offset-4"
                >
                  {email}
                </Link>
                <p className="text-muted-foreground">{t("loaded", { loaded, played })}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

async function ViewLinks({
  current,
  showTesters,
}: {
  current: View["show"];
  showTesters: boolean;
}) {
  const t = await getTranslations("admin.pool");
  return (
    <nav aria-label={t("filterLabel")}>
      <ul className="flex flex-wrap gap-2">
        {VIEWS.filter((show) => show !== "testers" || showTesters).map((show) => (
          <li key={show}>
            <Link
              href={href({ show, page: 1 })}
              aria-current={show === current ? "page" : undefined}
              className={cn(
                "inline-flex border px-3 py-1.5 text-sm",
                "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                show === current
                  ? "border-signal bg-signal/15 text-signal"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(show === "testers" ? "testers.heading" : show)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

async function Reported({ track }: { track: ReportedTrack }) {
  const [t, tReasons, format] = await Promise.all([
    getTranslations("admin.pool"),
    getTranslations("pool.report.reasons"),
    getFormatter(),
  ]);
  const waitsForAiRule = track.reports.some(
    ({ reason, decision }) => reason === "made_by_ai" && decision === null,
  );
  return (
    <article className="flex min-w-0 flex-col gap-4 pixel-box border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-pixel text-base wrap-anywhere">{track.title}</h3>
          <p className="text-sm wrap-anywhere text-muted-foreground">
            {t("by", { artist: track.artist })}
          </p>
          {track.owner ? (
            <Link
              href={`/admin/users/${track.owner.userId}`}
              className="text-sm wrap-anywhere underline underline-offset-4"
            >
              {t("account", { email: track.owner.email })}
            </Link>
          ) : null}
        </div>
        <Badge variant="outline">{t(`state.${track.state}`)}</Badge>
      </header>
      {track.removedReason ? (
        <p className="text-sm wrap-anywhere">{t("removedWhy", { reason: track.removedReason })}</p>
      ) : null}
      {track.hasAudio ? (
        <audio
          controls
          controlsList="nodownload"
          preload="none"
          src={`/admin/pool/${track.trackId}/audio`}
          aria-label={`${t("listen")}: ${track.title}`}
          className="w-full max-w-xl"
        />
      ) : null}
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-medium">{t("reports")}</h4>
        <ul className="flex flex-col gap-3">
          {track.reports.map((report) => (
            <li key={report.id} className="border-s-2 ps-3 text-sm">
              <p className="font-medium">
                {tReasons(report.reason)}
                {report.decision ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · {t(`decision.${report.decision}`)}
                  </span>
                ) : null}
              </p>
              {report.words ? (
                <p className="wrap-anywhere whitespace-pre-line">{report.words}</p>
              ) : null}
              <p className="text-xs wrap-anywhere text-muted-foreground">
                {t("reportLine", {
                  who: report.reporterEmail ?? t("someone"),
                  when: format.dateTime(report.createdAt, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })}
              </p>
            </li>
          ))}
        </ul>
        {waitsForAiRule ? (
          <p className="max-w-prose text-sm text-muted-foreground">
            {t("aiRule")}
            {track.agreedToAiRule ? null : ` ${t("beforeAiRule")}`}
          </p>
        ) : null}
      </div>
      {track.state === "removed" ? (
        <ActionForm
          action={putBackInPoolAction.bind(null, track.trackId)}
          className="flex flex-col items-start gap-2"
        >
          <PendingButton variant="outline">{t("putBack")}</PendingButton>
          <p className="text-xs text-muted-foreground">{t("putBackNote")}</p>
        </ActionForm>
      ) : (
        <>
          <ReasonForm
            action={removeFromPoolAction.bind(null, track.trackId)}
            label={t("reason")}
            hint={t("reasonHint")}
            button={t("takeOut")}
          />
          {track.openReports > 0 ? (
            <ActionForm action={keepInPoolAction.bind(null, track.trackId)}>
              <PendingButton variant="outline">{t("keep")}</PendingButton>
            </ActionForm>
          ) : null}
        </>
      )}
    </article>
  );
}

/** The message as it was reported, with what came just before it. The rest of the chat stays private. */
async function ReportedMessageCard({ report }: { report: ReportedMessage }) {
  const [t, tReasons, format] = await Promise.all([
    getTranslations("admin.pool"),
    getTranslations("pool.report.reasons"),
    getFormatter(),
  ]);
  const { writer, reporterEmail, decision } = report;
  return (
    <article className="flex min-w-0 flex-col gap-4 pixel-box border bg-card p-4">
      <header className="min-w-0">
        <h4 className="font-pixel text-base">{t(`messageFrom.${report.from}`)}</h4>
        {writer ? (
          <Link
            href={`/admin/users/${writer.userId}`}
            className="text-sm wrap-anywhere underline underline-offset-4"
          >
            {t("writer", { email: writer.email })}
          </Link>
        ) : null}
      </header>
      {report.before.length === 0 ? null : (
        <div className="flex flex-col gap-2 text-sm text-muted-foreground">
          <h5 className="font-medium">{t("before")}</h5>
          <ul className="flex flex-col gap-2">
            {report.before.map(({ from, text }, at) => (
              <li key={at} className="wrap-anywhere">
                <span className="font-medium">{t(`side.${from}`)}</span>
                <p dir="auto" className="whitespace-pre-line">
                  {text ?? t("wordsGone")}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <h5 className="text-sm font-medium">{t("message")}</h5>
        <p dir="auto" className="wrap-anywhere whitespace-pre-line">
          {report.message ?? t("wordsGone")}
        </p>
        {report.isThere || decision !== null ? null : (
          <p className="text-sm text-muted-foreground">{t("goneSince")}</p>
        )}
      </div>
      <div className="border-s-2 ps-3 text-sm">
        <p className="font-medium">
          {tReasons(report.reason)}
          {decision ? (
            <span className="text-muted-foreground"> · {t(`messageDecision.${decision}`)}</span>
          ) : null}
        </p>
        {report.words ? <p className="wrap-anywhere whitespace-pre-line">{report.words}</p> : null}
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {t("reportLine", {
            who: reporterEmail ?? t("someone"),
            when: format.dateTime(report.createdAt, { dateStyle: "medium", timeStyle: "short" }),
          })}
        </p>
      </div>
      {decision === null ? (
        <>
          {report.isThere ? (
            <ReasonForm
              action={deleteMessageAction.bind(null, report.id)}
              label={t("messageReason")}
              hint={t("messageReasonHint")}
              button={t("deleteMessage")}
            />
          ) : null}
          <ActionForm action={keepMessageAction.bind(null, report.id)}>
            <PendingButton variant="outline">
              {t(report.isThere ? "keepMessage" : "closeReport")}
            </PendingButton>
          </ActionForm>
        </>
      ) : null}
    </article>
  );
}
