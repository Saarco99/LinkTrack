import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { requireAdmin } from "@/server/auth/admin";
import { getTicket } from "@/server/repositories/support-tickets";
import { TicketStatusBadge } from "@/components/ticket-status-badge";
import { updateTicketAction } from "../actions";
import { TicketForm } from "./ticket-form";

export const instant = false;

export default async function AdminTicketPage({ params }: PageProps<"/admin/tickets/[ticketId]">) {
  await requireAdmin();
  const { ticketId } = await params;
  if (!z.uuid().safeParse(ticketId).success) notFound();
  const [t, format, ticket] = await Promise.all([
    getTranslations("admin.tickets"),
    getFormatter(),
    getTicket(ticketId),
  ]);
  if (!ticket) notFound();

  const facts: [string, ReactNode][] = [
    [
      t("from"),
      <Link
        key="from"
        href={`/admin/users/${ticket.userId}`}
        className="break-all underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {`${ticket.userName} · ${ticket.userEmail}`}
      </Link>,
    ],
    [t("sentOn"), format.dateTime(ticket.createdAt, { dateStyle: "medium", timeStyle: "short" })],
    [t("page"), ticket.pagePath ?? t("unknown")],
    [t("version"), ticket.appVersion ?? t("unknown")],
  ];

  return (
    <section aria-labelledby="ticket-heading" className="flex max-w-2xl flex-col gap-4">
      <Link
        href="/admin/tickets"
        className="tap-room self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {t("back")}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="ticket-heading" className="font-pixel text-xl">
          {t("ticketHeading")}
        </h2>
        <TicketStatusBadge status={ticket.status} />
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-2 pixel-box border bg-card p-4">
        <h3 className="font-pixel text-sm text-signal">{t("message")}</h3>
        <p className="text-sm break-words whitespace-pre-wrap">{ticket.message}</p>
      </div>
      <div className="pixel-box border bg-card p-4">
        <TicketForm
          action={updateTicketAction.bind(null, ticket.id)}
          reply={ticket.reply}
          status={ticket.status}
        />
      </div>
    </section>
  );
}
