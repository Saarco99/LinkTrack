import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { ActionForm } from "@/components/action-form";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireAdmin } from "@/server/auth/admin";
import { DECIDED_KEPT_DAYS } from "@/server/domain/artist-page/reports";
import { pagePath } from "@/server/domain/artist-page/view";
import { takenDownPath } from "@/server/services/artist-pages";
import { listReportedPages, type ReportedPage } from "@/server/services/artist-page-reports";
import { ReasonForm } from "../pool/reason-form";
import { bringPageBackAction, keepPageAction, takePageDownAction } from "./actions";

const VIEWS = ["waiting", "decided"] as const;
const viewSchema = z.object({
  show: z.enum(VIEWS).catch("waiting"),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});

function href(show: (typeof VIEWS)[number], page = 1): string {
  const params = new URLSearchParams();
  if (show !== "waiting") params.set("show", show);
  if (page > 1) params.set("page", String(page));
  return params.size > 0 ? `/admin/artist-pages?${params}` : "/admin/artist-pages";
}

export const instant = false;

export default async function AdminArtistPages({ searchParams }: PageProps<"/admin/artist-pages">) {
  await requireAdmin();
  const { show, page } = viewSchema.parse(await searchParams);
  const waiting = show === "waiting";
  const [t, { pages, hasMore }] = await Promise.all([
    getTranslations("admin.artistPages"),
    listReportedPages({ waiting, page }),
  ]);
  return (
    <section aria-labelledby="page-reports-heading" className="flex flex-col gap-4">
      <h2 id="page-reports-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">
        {t("explain", { days: DECIDED_KEPT_DAYS })}
      </p>
      <nav aria-label={t("filterLabel")}>
        <ul className="flex flex-wrap gap-2">
          {VIEWS.map((view) => (
            <li key={view}>
              <Link
                href={href(view)}
                aria-current={view === show ? "page" : undefined}
                className={cn(
                  "inline-flex border px-3 py-1.5 text-sm",
                  "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  view === show
                    ? "border-signal bg-signal/15 text-signal"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(view)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {/* Read out again after a decision, when the card of the page goes away. */}
      <p role="status" className="text-muted-foreground">
        {pages.length > 0
          ? t("onThisPage", { count: pages.length })
          : t(waiting ? "noneWaiting" : "noneDecided")}
      </p>
      {pages.length === 0 ? null : (
        <ul className="flex flex-col gap-4">
          {pages.map((reported) => (
            <li key={reported.workspaceId}>
              <Reported page={reported} />
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={href(show, page - 1)} className={buttonVariants({ variant: "outline" })}>
            {t("previous")}
          </Link>
        ) : null}
        {hasMore ? (
          <Link href={href(show, page + 1)} className={buttonVariants({ variant: "outline" })}>
            {t("next")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}

async function Reported({ page }: { page: ReportedPage }) {
  const [t, tReasons, format] = await Promise.all([
    getTranslations("admin.artistPages"),
    getTranslations("artistPage.report.reasons"),
    getFormatter(),
  ]);
  const { workspaceId, address, state } = page;
  const where =
    state === "shown"
      ? pagePath(address)
      : state === "takenDown"
        ? takenDownPath(workspaceId)
        : null;
  return (
    <article className="flex min-w-0 flex-col gap-4 pixel-box border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-pixel text-base wrap-anywhere">
            <bdi>{page.name}</bdi>
          </h3>
          <p className="text-sm wrap-anywhere text-muted-foreground">@{address}</p>
          {page.owner ? (
            <Link
              href={`/admin/users/${page.owner.userId}`}
              className="text-sm wrap-anywhere underline underline-offset-4"
            >
              {t("account", { email: page.owner.email })}
            </Link>
          ) : null}
        </div>
        <Badge variant="outline">{t(`state.${state}`)}</Badge>
      </header>
      {page.takenDownReason ? (
        <p className="text-sm wrap-anywhere whitespace-pre-line">
          {t("takenDownWhy", { reason: page.takenDownReason })}
        </p>
      ) : null}
      {where ? (
        <a
          href={where}
          target="_blank"
          rel="noopener"
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          {t(state === "shown" ? "open" : "openTakenDown")}
        </a>
      ) : null}
      {page.reports.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">{t("reports")}</h4>
          <ul className="flex flex-col gap-3">
            {page.reports.map((report) => (
              <li key={report.id} className="min-w-0 border-s-2 ps-3 text-sm">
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
                  <p dir="auto" className="wrap-anywhere whitespace-pre-line">
                    {report.words}
                  </p>
                ) : null}
                <p className="text-xs wrap-anywhere text-muted-foreground">
                  {format.dateTime(report.createdAt, { dateStyle: "medium", timeStyle: "short" })}
                </p>
                {report.email ? (
                  <p className="wrap-anywhere">
                    {t("wantsAnswer")}{" "}
                    <a
                      href={`mailto:${encodeURI(report.email)}`}
                      className="underline underline-offset-4"
                    >
                      {report.email}
                    </a>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {state === "takenDown" ? (
        <ActionForm
          action={bringPageBackAction.bind(null, workspaceId)}
          className="flex flex-col items-start gap-2"
        >
          <PendingButton variant="outline">{t("bringBack")}</PendingButton>
          <p className="text-xs text-muted-foreground">{t("bringBackNote")}</p>
        </ActionForm>
      ) : (
        <>
          <ReasonForm
            action={takePageDownAction.bind(null, workspaceId)}
            label={t("reason")}
            hint={t("reasonHint")}
            button={t("takeDown")}
          />
          {page.openReports > 0 ? (
            <ActionForm action={keepPageAction.bind(null, workspaceId)}>
              <PendingButton variant="outline">{t("keep")}</PendingButton>
            </ActionForm>
          ) : null}
        </>
      )}
    </article>
  );
}
