import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireAdmin } from "@/server/auth/admin";
import { listReportedComments, type ReportedComment } from "@/server/services/pool-comment-reports";
import { listReportedTracks, type ReportedTrack } from "@/server/services/pool-reports";
import {
  deleteCommentAction,
  keepCommentAction,
  keepInPoolAction,
  putBackInPoolAction,
  removeFromPoolAction,
} from "./actions";
import { ReasonForm } from "./reason-form";

const FILTERS = ["waiting", "decided"] as const;
const viewSchema = z.object({
  show: z.enum(FILTERS).catch("waiting"),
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
  const waiting = view.show === "waiting";
  const [t, { tracks, ...moreTracks }, { comments, ...moreComments }] = await Promise.all([
    getTranslations("admin.pool"),
    listReportedTracks({ waiting, page: view.page }),
    listReportedComments({ waiting, page: view.page }),
  ]);
  const hasMore = moreTracks.hasMore || moreComments.hasMore;
  return (
    <section aria-labelledby="pool-reports-heading" className="flex flex-col gap-4">
      <h2 id="pool-reports-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t("explain")}</p>
      <nav aria-label={t("filterLabel")}>
        <ul className="flex flex-wrap gap-2">
          {FILTERS.map((show) => (
            <li key={show}>
              <Link
                href={href({ show, page: 1 })}
                aria-current={show === view.show ? "page" : undefined}
                className={cn(
                  "inline-flex border px-3 py-1.5 text-sm",
                  "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  show === view.show
                    ? "border-signal bg-signal/15 text-signal"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(show)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {/* Read out again after a decision, when the card of the track goes away. */}
      <p role="status" className="text-muted-foreground">
        {tracks.length + comments.length > 0
          ? t("onThisPage", { count: tracks.length + comments.length })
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
      {comments.length === 0 ? null : (
        <>
          <h3 className="font-pixel text-lg">{t("comments")}</h3>
          <ul className="flex flex-col gap-4">
            {comments.map((comment) => (
              <li key={comment.id}>
                <ReportedCommentCard report={comment} />
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex gap-2">
        {view.page > 1 ? (
          <Link
            href={href({ ...view, page: view.page - 1 })}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("previous")}
          </Link>
        ) : null}
        {hasMore ? (
          <Link
            href={href({ ...view, page: view.page + 1 })}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("next")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

async function Reported({ track }: { track: ReportedTrack }) {
  const [t, tReasons, format] = await Promise.all([
    getTranslations("admin.pool"),
    getTranslations("pool.report.reasons"),
    getFormatter(),
  ]);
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
      </div>
      {track.state === "removed" ? (
        <form
          action={putBackInPoolAction.bind(null, track.trackId)}
          className="flex flex-col items-start gap-2"
        >
          <PendingButton variant="outline">{t("putBack")}</PendingButton>
          <p className="text-xs text-muted-foreground">{t("putBackNote")}</p>
        </form>
      ) : (
        <>
          <ReasonForm
            action={removeFromPoolAction.bind(null, track.trackId)}
            label={t("reason")}
            hint={t("reasonHint")}
            button={t("takeOut")}
          />
          {track.openReports > 0 ? (
            <form action={keepInPoolAction.bind(null, track.trackId)}>
              <PendingButton variant="outline">{t("keep")}</PendingButton>
            </form>
          ) : null}
        </>
      )}
    </article>
  );
}

async function ReportedCommentCard({ report }: { report: ReportedComment }) {
  // The words that were reported may not be what a decision is about any more.
  const changed =
    report.decision === null && report.writer !== null && report.now !== report.comment;
  const [t, tReasons, format] = await Promise.all([
    getTranslations("admin.pool"),
    getTranslations("pool.report.reasons"),
    getFormatter(),
  ]);
  return (
    <article className="flex min-w-0 flex-col gap-4 pixel-box border bg-card p-4">
      <header className="min-w-0">
        <h4 className="font-pixel text-base wrap-anywhere">
          {t("commentOn", { track: report.track })}
        </h4>
        {report.writer ? (
          <Link
            href={`/admin/users/${report.writer.userId}`}
            className="text-sm wrap-anywhere underline underline-offset-4"
          >
            {t("writer", { email: report.writer.email })}
          </Link>
        ) : null}
      </header>
      <p dir="auto" className="wrap-anywhere whitespace-pre-line">
        {report.comment ?? t("writerLeft")}
      </p>
      {changed ? (
        <div className="text-sm">
          <p className="font-medium">{t(report.now === null ? "deletedSince" : "changedSince")}</p>
          {report.now === null ? null : (
            <p dir="auto" className="wrap-anywhere whitespace-pre-line">
              {report.now}
            </p>
          )}
        </div>
      ) : null}
      <div className="border-s-2 ps-3 text-sm">
        <p className="font-medium">
          {tReasons(report.reason)}
          {report.decision ? (
            <span className="text-muted-foreground">
              {" "}
              · {t(`commentDecision.${report.decision}`)}
            </span>
          ) : null}
        </p>
        {report.words ? <p className="wrap-anywhere whitespace-pre-line">{report.words}</p> : null}
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {t("reportLine", {
            who: report.reporterEmail ?? t("someone"),
            when: format.dateTime(report.createdAt, { dateStyle: "medium", timeStyle: "short" }),
          })}
        </p>
      </div>
      {report.decision === null ? (
        <>
          {report.writer ? (
            <ReasonForm
              action={deleteCommentAction.bind(null, report.id)}
              label={t("commentReason")}
              hint={t("commentReasonHint")}
              button={t("deleteComment")}
            />
          ) : null}
          <form action={keepCommentAction.bind(null, report.id)}>
            <PendingButton variant="outline">
              {t(report.writer ? "keepComment" : "closeReport")}
            </PendingButton>
          </form>
        </>
      ) : null}
    </article>
  );
}
