import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireAdmin } from "@/server/auth/admin";
import { TICKET_STATUSES } from "@/server/domain/support-tickets";
import { listTickets } from "@/server/repositories/support-tickets";
import { TicketStatusBadge } from "@/components/ticket-status-badge";

const FILTERS = [...TICKET_STATUSES, "all"] as const;
type Filter = (typeof FILTERS)[number];
const filterSchema = z.enum(FILTERS).catch("open");

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function href(filter: Filter, page: number): string {
  const params = new URLSearchParams();
  if (filter !== "open") params.set("status", filter);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return search ? `/admin/tickets?${search}` : "/admin/tickets";
}

export const instant = false;

export default async function AdminTicketsPage({ searchParams }: PageProps<"/admin/tickets">) {
  await requireAdmin();
  const params = await searchParams;
  const filter = filterSchema.parse(first(params.status));
  const pageNumber = Number(first(params.page));
  const page = Number.isInteger(pageNumber) && pageNumber > 0 ? Math.min(pageNumber, 10_000) : 1;
  const [t, format, result] = await Promise.all([
    getTranslations("admin.tickets"),
    getFormatter(),
    listTickets({ status: filter === "all" ? undefined : filter, page }),
  ]);

  return (
    <section aria-labelledby="tickets-heading" className="flex flex-col gap-4">
      <h2 id="tickets-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t("explain")}</p>
      <nav aria-label={t("filterLabel")}>
        <ul className="flex flex-wrap gap-2">
          {FILTERS.map((option) => (
            <li key={option}>
              <Link
                href={href(option, 1)}
                aria-current={option === filter ? "page" : undefined}
                className={cn(
                  "inline-flex border px-3 py-1.5 text-sm",
                  "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  option === filter
                    ? "border-signal bg-signal/15 text-signal"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`filters.${option}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {result.rows.length === 0 ? (
        <p className="text-muted-foreground">{t("none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {result.rows.map((row) => (
            <li key={row.id} className="flex min-w-0 flex-col gap-2 pixel-box border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <TicketStatusBadge status={row.status} />
                <span className="text-xs break-all text-muted-foreground">
                  {t("rowLine", {
                    email: row.userEmail,
                    when: format.dateTime(row.createdAt, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
                </span>
              </div>
              <Link
                href={`/admin/tickets/${row.id}`}
                className="line-clamp-2 text-sm break-words underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {row.preview}
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={href(filter, page - 1)} className={buttonVariants({ variant: "outline" })}>
            {t("previous")}
          </Link>
        ) : null}
        {result.hasMore ? (
          <Link href={href(filter, page + 1)} className={buttonVariants({ variant: "outline" })}>
            {t("next")}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
