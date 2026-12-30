import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import { requireMember } from "@/server/auth/session";
import { cleanPagePath } from "@/server/domain/support-tickets";
import { listOwnTickets } from "@/server/repositories/support-tickets";
import { ReportForm } from "./report-form";
import { TicketStatusBadge } from "@/components/ticket-status-badge";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("tickets");
  return { title: t("metaTitle") };
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** "Report a problem": a short form, and the member's own reports with answers. */
export default async function ReportProblemPage({ searchParams }: PageProps<"/help/report">) {
  const { user, membership } = await requireMember();
  const from = cleanPagePath(first((await searchParams).from)) ?? "";
  const [t, format, tickets] = await Promise.all([
    getTranslations("tickets"),
    getArtistFormatter(),
    listOwnTickets(membership.workspaceId, user.id),
  ]);
  const when = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <PageTitle tagline="report">{t("title")}</PageTitle>
      <p className="max-w-prose text-muted-foreground">{t("intro")}</p>
      <section className="max-w-2xl pixel-box border bg-card p-4">
        <ReportForm page={from} />
      </section>

      <section aria-labelledby="your-reports" className="flex max-w-2xl flex-col gap-3">
        <h2 id="your-reports" className="font-pixel text-xl">
          {t("yours")}
        </h2>
        {tickets.length === 0 ? (
          <p className="text-muted-foreground">{t("none")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {tickets.map((ticket) => (
              <li
                key={ticket.id}
                className="flex min-w-0 flex-col gap-2 pixel-box border bg-card p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <TicketStatusBadge status={ticket.status} />
                  <span className="text-xs text-muted-foreground">
                    {t("sentOn", { when: when(ticket.createdAt) })}
                  </span>
                </div>
                <p className="text-sm break-words whitespace-pre-wrap">{ticket.message}</p>
                {ticket.pagePath ? (
                  <p className="text-xs break-words text-muted-foreground">
                    {t("onPage", { page: ticket.pagePath })}
                  </p>
                ) : null}
                {ticket.reply ? (
                  <div className="flex flex-col gap-1 border-s-2 border-success ps-3">
                    <p className="font-pixel text-sm text-success">{t("answer")}</p>
                    <p className="text-sm break-words whitespace-pre-wrap">{ticket.reply}</p>
                    {ticket.repliedAt ? (
                      <p className="text-xs text-muted-foreground">
                        {t("answeredOn", { when: when(ticket.repliedAt) })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
