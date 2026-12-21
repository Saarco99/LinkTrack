import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { io } from "next/cache";
import { Suspense } from "react";
import { z } from "zod";
import { ContactAvatar } from "@/components/contact-avatar";
import { ContactSoundCloudSignals } from "@/components/soundcloud/soundcloud-signals";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { WarmBadge } from "@/components/warm-badge";
import { requireMember } from "@/server/auth/session";
import { NO_WARMTH, type Warmth } from "@/server/domain/contacts/warmth";
import {
  getContactTimeline,
  type ContactTimelineEntry,
} from "@/server/repositories/contact-timeline";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { getContact, type ContactDetails } from "@/server/repositories/contacts";
import { eraseContactAction, setContactArchivedAction, updateContactAction } from "../actions";
import { ContactForm, type ContactFormValues } from "../contact-form";
import { contactFormOptions } from "../form-options";
import { SampleBadge } from "../../sample-data/sample-badge";
import { EraseContactForm } from "./erase-contact-form";

export default async function ContactPage({
  params,
  searchParams,
}: PageProps<"/contacts/[contactId]">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <ContactDetail params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function formValues(contact: ContactDetails): ContactFormValues {
  return {
    name: contact.name,
    alias: contact.alias ?? "",
    role: contact.role,
    tier: contact.tier ?? "",
    email: contact.email ?? "",
    soundcloudUrl: contact.soundcloudUrl ?? "",
    trackstackInboxUrl: contact.trackstackInboxUrl ?? "",
    instagramHandle: contact.instagramHandle ?? "",
    country: contact.country ?? "",
    timezone: contact.timezone ?? "",
    preferredChannel: contact.preferredChannel ?? "",
    genres: contact.genres.join(", "),
    tags: contact.tags.join(", "),
    labelDemoPolicy: contact.labelDemoPolicy ?? "",
    notes: contact.notes ?? "",
    doNotContact: contact.doNotContact ? "on" : "",
  };
}

async function ContactDetail({
  params,
  searchParams,
}: Pick<PageProps<"/contacts/[contactId]">, "params" | "searchParams">) {
  const [{ contactId }, query, { membership, sessionId }, t, format] = await Promise.all([
    params,
    searchParams,
    requireMember(),
    getTranslations("contacts"),
    getFormatter(),
  ]);
  if (!z.uuid().safeParse(contactId).success) notFound();
  const [contact, warmth, timeline] = await Promise.all([
    getContact(membership.workspaceId, contactId),
    contactWarmth(membership.workspaceId, [contactId]),
    getContactTimeline(membership.workspaceId, contactId),
  ]);
  if (!contact) notFound();
  const archived = contact.archivedAt !== null;
  // "Now" for the SoundCloud results, which last 12 hours.
  await io();
  const now = new Date();

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/contacts" className="text-sm text-muted-foreground hover:text-foreground">
          ← {t("backToList")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <ContactAvatar url={contact.soundcloudAvatarUrl} size="lg" />
            <PageTitle tagline="contact">
              {contact.name}
              {contact.alias ? (
                <span className="text-muted-foreground"> · {contact.alias}</span>
              ) : null}
            </PageTitle>
            {contact.isSample ? <SampleBadge /> : null}
          </div>
          {contact.isSample ? null : (
            <form action={setContactArchivedAction.bind(null, contact.id, !archived)}>
              <Button type="submit" variant="outline">
                {archived ? t("unarchive") : t("archive")}
              </Button>
            </form>
          )}
        </div>
      </div>
      {contact.isSample ? <SampleContactNotice /> : null}
      {query.merged === "1" ? (
        <Alert role="status">
          <AlertDescription>{t("duplicates.mergedNotice")}</AlertDescription>
        </Alert>
      ) : null}
      {archived ? (
        <Alert>
          <AlertDescription>{t("archivedNotice")}</AlertDescription>
        </Alert>
      ) : null}
      {contact.emailBouncedAt && contact.email ? (
        <Alert variant="destructive">
          <AlertDescription>
            {t("emailBouncedNotice", {
              email: contact.email,
              date: format.dateTime(contact.emailBouncedAt, { dateStyle: "medium" }),
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      <ListeningSummary warmth={warmth.get(contact.id) ?? NO_WARMTH} />
      <ContactTimeline items={timeline} />
      {contact.isSample ? null : (
        <ContactSoundCloudSignals
          scope={{ workspaceId: membership.workspaceId, sessionId, now }}
          contactId={contact.id}
          profileUrl={contact.soundcloudUrl}
        />
      )}
      {/* Read-only: a real person typed over a sample one would go with the sample data. */}
      {contact.isSample ? null : (
        <>
          <ContactForm
            action={updateContactAction.bind(null, contact.id)}
            initial={formValues(contact)}
            initialAvatarUrl={contact.soundcloudAvatarUrl}
            options={await contactFormOptions({ timezone: contact.timezone })}
            mode="edit"
          />
          <EraseContactForm
            action={eraseContactAction.bind(null, contact.id)}
            name={contact.name}
          />
        </>
      )}
    </>
  );
}

async function SampleContactNotice() {
  const t = await getTranslations("sampleData.contact");
  return (
    <Alert role="note">
      <AlertTitle>{t("title")}</AlertTitle>
      <AlertDescription>{t("description")}</AlertDescription>
    </Alert>
  );
}

async function ContactTimeline({ items }: { items: readonly ContactTimelineEntry[] }) {
  const [t, tStates, tChannels, tBounces, format] = await Promise.all([
    getTranslations("contacts.timeline"),
    getTranslations("campaigns.states"),
    getTranslations("sent.channels"),
    getTranslations("bounces.short"),
    getFormatter(),
  ]);
  const timelineLabel = (item: ContactTimelineEntry): string => {
    switch (item.kind) {
      case "message_state":
        return t("messageState", { state: tStates(item.state) });
      case "opened":
      case "played":
      case "downloaded":
      case "replied":
        return t(item.kind);
      case "went_to_soundcloud":
        return t("wentToSoundCloud");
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
      case "answered":
        return t("answered");
    }
  };
  return (
    <section aria-labelledby="contact-timeline-heading" className="flex flex-col gap-3">
      <h2 id="contact-timeline-heading" className="font-pixel text-xl">
        {t("heading")}
      </h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-border pixel-box border bg-card px-4">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
            >
              <div className="min-w-0 flex-1">
                <p
                  className={
                    item.kind === "bounced" ? "font-medium text-destructive" : "font-medium"
                  }
                >
                  {timelineLabel(item)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {item.campaignName} · {item.trackTitle}
                  {item.releaseTrackTitle ? `: ${item.releaseTrackTitle}` : ""} ·{" "}
                  {tChannels(item.channel)}
                </p>
                {item.kind === "feedback" && item.comment ? (
                  <blockquote className="mt-1 text-sm text-muted-foreground">
                    “{item.comment}”
                  </blockquote>
                ) : null}
                {item.kind === "answered" ? (
                  <dl className="mt-1 flex flex-col gap-1 text-sm">
                    {item.answers.map((answer, index) => (
                      <div key={index}>
                        <dt className="text-muted-foreground">{answer.questionText}</dt>
                        <dd className="break-words">{answer.answer}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {item.kind === "feedback" && item.favoriteTitle ? (
                  <p className="text-sm text-muted-foreground">
                    {t("favorite", { track: item.favoriteTitle })}
                  </p>
                ) : null}
                {item.kind !== "feedback" ? null : item.trackAnswers.length > 0 ? (
                  <ul className="text-sm text-muted-foreground">
                    {item.trackAnswers.map((answer, index) => (
                      <li key={index}>
                        {t(`trackWillPlay.${answer.willPlay}`, { track: answer.title })}
                      </li>
                    ))}
                  </ul>
                ) : item.willPlay ? (
                  <p className="text-sm text-muted-foreground">{t(`willPlay.${item.willPlay}`)}</p>
                ) : null}
                {item.kind === "replied" && item.snippet ? (
                  <blockquote className="mt-1 text-sm text-muted-foreground">
                    “{item.snippet}”
                  </blockquote>
                ) : null}
              </div>
              <time className="text-xs text-muted-foreground">
                {format.dateTime(item.happenedAt, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** How this person usually responds to promos, from LinkTrack's own listening data. */
async function ListeningSummary({ warmth }: { warmth: Warmth }) {
  const t = await getTranslations("contacts.warmth");
  return (
    <section aria-labelledby="listening-heading" className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <h2 id="listening-heading" className="font-pixel text-xl">
          {t("heading")}
        </h2>
        {warmth.warm ? <WarmBadge /> : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {warmth.sent === 0
          ? t("none")
          : t("summary", { sent: warmth.sent, opened: warmth.opened, finished: warmth.finished })}
      </p>
    </section>
  );
}
