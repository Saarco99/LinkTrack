import { ActionForm } from "@/components/action-form";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Disclosure } from "@/components/disclosure";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import type { FormValues } from "@/lib/form";
import {
  listContactChoices,
  listSupportEntries,
  listWillPlaySuggestions,
  type SupportEntryView,
} from "@/server/repositories/support-log";
import { listReportLinks } from "@/server/repositories/track-reports";
import { ReportLinkForm } from "./report-link-form";
import {
  createReportLinkAction,
  deleteSupportEntryAction,
  revokeReportLinkAction,
  saveSupportEntryAction,
} from "./support-actions";
import { SupportEntryForm } from "./support-entry-form";

function calendarDay(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

/**
 * The track page's support log: what was logged, who said they'll play it,
 * and the form. `editId` and `fromContactId` come from the address, so the
 * edit and "add from feedback" buttons are plain links.
 */
export async function SupportSection({
  workspaceId,
  trackId,
  editId,
  fromContactId,
  saved,
  answered,
  today,
}: {
  workspaceId: string;
  trackId: string;
  editId: string | null;
  fromContactId: string | null;
  saved: boolean;
  /** The page answers a form, whose errors must not be folded away. */
  answered: boolean;
  /** The artist's "today" as YYYY-MM-DD, the default date of a new entry. */
  today: string;
}) {
  const [t, format, entries, suggestions, contacts] = await Promise.all([
    getTranslations("tracks.support"),
    getArtistFormatter(),
    listSupportEntries(workspaceId, trackId),
    listWillPlaySuggestions(workspaceId, trackId),
    listContactChoices(workspaceId),
  ]);
  const day = (value: string) =>
    format.dateTime(calendarDay(value), { dateStyle: "medium", timeZone: "UTC" });
  const editing = editId ? (entries.find((entry) => entry.id === editId) ?? null) : null;
  const whoOf = (entry: SupportEntryView) => entry.who || t("nameRemoved");

  const initial: FormValues = editing
    ? {
        contactId: editing.contactId ?? "",
        supporterName: editing.supporterName ?? "",
        kind: editing.kind,
        outlet: editing.outlet ?? "",
        playedOn: editing.playedOn,
        url: editing.url ?? "",
      }
    : { contactId: fromContactId ?? "", kind: "radio", playedOn: today };
  // An archived contact who said "yes" is still a valid pick for their own entry.
  const pickable =
    fromContactId && !contacts.some((contact) => contact.id === fromContactId)
      ? [
          ...contacts,
          ...suggestions
            .filter((suggestion) => suggestion.contactId === fromContactId)
            .map((suggestion) => ({ id: suggestion.contactId, name: suggestion.name })),
        ]
      : editing?.contactId && !contacts.some((contact) => contact.id === editing.contactId)
        ? [...contacts, { id: editing.contactId, name: editing.who }]
        : contacts;

  return (
    <section aria-labelledby="support-heading">
      <Disclosure
        heading={
          <h2 id="support-heading" className="font-pixel text-xl">
            {t("heading")}
          </h2>
        }
        note={
          suggestions.length > 0
            ? t("noteWaiting", { count: suggestions.length })
            : t("note", { count: entries.length })
        }
        defaultOpen={answered || saved || editing !== null || fromContactId !== null}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">{t("description")}</p>
          {saved ? (
            <Alert role="status">
              <AlertDescription>{t("form.saved")}</AlertDescription>
            </Alert>
          ) : null}

          {entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          ) : (
            <ul className="pixel-box flex flex-col divide-y divide-border border">
              {entries.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <p className="font-medium">
                      {whoOf(entry)}
                      {entry.outlet ? (
                        <span className="text-muted-foreground"> · {entry.outlet}</span>
                      ) : null}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t(`kinds.${entry.kind}`)} · {day(entry.playedOn)}
                      {entry.url ? (
                        <>
                          {" · "}
                          <a
                            href={entry.url}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="break-all underline underline-offset-4"
                            dir="ltr"
                          >
                            {entry.url}
                          </a>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <Link
                    href={`/tracks/${trackId}?editSupport=${entry.id}#support-form-heading`}
                    className={buttonVariants({ variant: "ghost", size: "sm" })}
                    aria-label={t("editLabel", { who: whoOf(entry), date: day(entry.playedOn) })}
                  >
                    {t("edit")}
                  </Link>
                  <ActionForm action={deleteSupportEntryAction.bind(null, entry.id)}>
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      aria-label={t("deleteLabel", {
                        who: whoOf(entry),
                        date: day(entry.playedOn),
                      })}
                    >
                      {t("delete")}
                    </Button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}

          {suggestions.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-base font-medium">{t("suggestions.heading")}</h3>
              <p className="text-sm text-muted-foreground">{t("suggestions.description")}</p>
              <ul className="flex flex-col gap-2">
                {suggestions.map((suggestion) => (
                  <li key={suggestion.contactId} className="flex flex-wrap items-center gap-3">
                    <span className="font-medium">{suggestion.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {t("suggestions.answered", {
                        date: format.dateTime(suggestion.answeredAt, { dateStyle: "medium" }),
                      })}
                    </span>
                    <Link
                      href={`/tracks/${trackId}?supportFrom=${suggestion.contactId}#support-form-heading`}
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                      aria-label={t("suggestions.addLabel", { name: suggestion.name })}
                    >
                      {t("suggestions.add")}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <SupportEntryForm
            key={editing?.id ?? fromContactId ?? "new"}
            action={saveSupportEntryAction.bind(null, trackId, editing?.id ?? null)}
            contacts={pickable}
            initial={initial}
            mode={editing ? "edit" : "add"}
            cancelHref={editing || fromContactId ? `/tracks/${trackId}#support-heading` : null}
          />
          <p className="text-xs text-muted-foreground">{t("privacyNote")}</p>
        </div>
      </Disclosure>
    </section>
  );
}

export async function ReportLinksSection({
  workspaceId,
  trackId,
  now,
  answered,
}: {
  workspaceId: string;
  trackId: string;
  now: Date;
  /** The page answers a form: a new link shows only this once, so not folded away. */
  answered: boolean;
}) {
  const [t, format, links] = await Promise.all([
    getTranslations("tracks.reports"),
    getArtistFormatter(),
    listReportLinks(workspaceId, trackId),
  ]);
  const date = (value: Date) => format.dateTime(value, { dateStyle: "medium" });

  return (
    <section aria-labelledby="reports-heading">
      <Disclosure
        heading={
          <h2 id="reports-heading" className="font-pixel text-xl">
            {t("heading")}
          </h2>
        }
        note={t("note", { count: links.length })}
        defaultOpen={answered}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted-foreground">{t("description")}</p>
            <Link
              href={`/tracks/${trackId}/report`}
              className="tap-room self-start text-sm underline underline-offset-4"
            >
              {t("preview")}
            </Link>
          </div>
          <ReportLinkForm action={createReportLinkAction.bind(null, trackId)} />
          <div className="flex flex-col gap-2">
            <h3 className="text-base font-medium">{t("listHeading")}</h3>
            {links.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("none")}</p>
            ) : (
              <ul className="pixel-box flex flex-col divide-y divide-border border">
                {links.map((link) => {
                  const label = link.label ?? t("unnamed");
                  const expired =
                    link.expiresAt !== null && link.expiresAt.getTime() <= now.getTime();
                  return (
                    <li key={link.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <p className="font-medium">{label}</p>
                        <p className="text-sm text-muted-foreground">
                          {t("createdOn", { date: date(link.createdAt) })} ·{" "}
                          {expired
                            ? t("expired")
                            : link.expiresAt
                              ? t("expires", { date: date(link.expiresAt) })
                              : t("noEnd")}
                        </p>
                      </div>
                      <ActionForm action={revokeReportLinkAction.bind(null, link.id)}>
                        <Button
                          type="submit"
                          variant="outline"
                          size="sm"
                          aria-label={t("revokeLabel", { label })}
                        >
                          {t("revoke")}
                        </Button>
                      </ActionForm>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </Disclosure>
    </section>
  );
}
