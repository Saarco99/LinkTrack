import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { io } from "next/cache";
import { Suspense } from "react";
import { z } from "zod";
import { ContactAvatar } from "@/components/contact-avatar";
import { ContactBell } from "@/components/contact-bell";
import { ContactSoundCloudSignals } from "@/components/soundcloud/soundcloud-signals";
import { Disclosure } from "@/components/disclosure";
import { PageLoading } from "@/components/pixel/page-loading";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import { requireMember } from "@/server/auth/session";
import { NO_WARMTH } from "@/server/domain/contacts/warmth";
import { splitWhatsAppNumber } from "@/server/domain/contacts/whatsapp-number";
import { localDateIn } from "@/server/domain/release-day";
import { getContactTimeline } from "@/server/repositories/contact-timeline";
import { contactWarmth } from "@/server/repositories/contact-warmth";
import { getCatalogTimeline } from "@/server/repositories/catalog-results";
import { lowestPlanWith } from "@/server/domain/plans";
import { catalogStatusOf } from "@/server/services/catalog";
import { isPersonalCopy } from "@/server/services/licence";
import { hasNotifications } from "@/server/services/phone-devices";
import { planNames } from "@/server/services/plan-names";
import { contactOptedOutAt, findNotContactable } from "@/server/services/suppression";
import { getContact, type ContactDetails } from "@/server/repositories/contacts";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import {
  copyCatalogLinkAction,
  eraseContactAction,
  newCatalogLinkAction,
  setCatalogEndAction,
  setCatalogTurnedOffAction,
  setContactArchivedAction,
  updateContactAction,
} from "../actions";
import { ContactForm, type ContactFormValues } from "../contact-form";
import { contactFormOptions } from "../form-options";
import { SampleBadge } from "../../sample-data/sample-badge";
import { CatalogBox } from "./catalog-box";
import { ContactHistory } from "./contact-history";
import { ContactWays } from "./contact-ways";
import { EraseContactForm } from "./erase-contact-form";
import { OpenedQuestion } from "./opened-question";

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
  const phone = splitWhatsAppNumber(contact.whatsappNumber ?? "");
  return {
    name: contact.name,
    alias: contact.alias ?? "",
    role: contact.role,
    tier: contact.tier ?? "",
    email: contact.email ?? "",
    soundcloudUrl: contact.soundcloudUrl ?? "",
    trackstackInboxUrl: contact.trackstackInboxUrl ?? "",
    instagramHandle: contact.instagramHandle ?? "",
    whatsappNumber: phone.number,
    // Without a number, the country they live in is the likeliest one.
    whatsappCountry: contact.whatsappNumber ? phone.country : (contact.country ?? ""),
    whatsappCodeTaken: phone.country === "" ? "" : "on",
    country: contact.country ?? "",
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
  const [{ contactId }, query, { user, membership, sessionId }, t, format] = await Promise.all([
    params,
    searchParams,
    requireMember(),
    getTranslations("contacts"),
    getArtistFormatter(),
  ]);
  if (!z.uuid().safeParse(contactId).success) notFound();
  const [contact, warmth, timeline, catalogTimeline, optedOutAt, reasons] = await Promise.all([
    getContact(membership.workspaceId, contactId),
    contactWarmth(membership.workspaceId, [contactId]),
    getContactTimeline(membership.workspaceId, contactId),
    getCatalogTimeline(membership.workspaceId, contactId),
    contactOptedOutAt(membership.workspaceId, contactId),
    findNotContactable(membership.workspaceId, [contactId]),
  ]);
  if (!contact) notFound();
  const archived = contact.archivedAt !== null;
  // They did not opt out with a link of their own; an address of theirs is blocked.
  const sharedOptOut = optedOutAt === null && reasons.get(contact.id) === "opted_out";
  // "Now" for the SoundCloud results, which last 12 hours.
  await io();
  const now = new Date();

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/contacts"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("backToList")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <ContactAvatar url={contact.soundcloudAvatarUrl} size="lg" />
            <PageTitle
              tagline={
                optedOutAt || sharedOptOut || contact.doNotContact ? "contactOff" : "contact"
              }
            >
              {contact.name}
              {contact.alias ? (
                <span className="text-muted-foreground"> · {contact.alias}</span>
              ) : null}
            </PageTitle>
            {optedOutAt ? (
              <Badge variant="destructive">{t("optedOutBadge")}</Badge>
            ) : sharedOptOut ? (
              <Badge variant="destructive">{t("sharedOptOutBadge")}</Badge>
            ) : contact.doNotContact ? (
              <Badge variant="destructive">{t("doNotContactBadge")}</Badge>
            ) : null}
            {contact.isSample ? <SampleBadge /> : null}
          </div>
          {contact.isSample ? null : (
            <ActionForm action={setContactArchivedAction.bind(null, contact.id, !archived)}>
              <Button type="submit" variant="outline">
                {archived ? t("unarchive") : t("archive")}
              </Button>
            </ActionForm>
          )}
        </div>
        <ContactWays contact={contact} />
        {/* Made up, or they said no: nothing of theirs is told. */}
        {contact.isSample || optedOutAt || sharedOptOut ? null : (
          <ContactBell
            contactId={contact.id}
            hasBell={contact.hasBell}
            hasDevice={await hasNotifications(user.id)}
          />
        )}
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
      {optedOutAt ? (
        <Alert variant="destructive">
          <AlertDescription>
            {t("optedOutNotice", { date: format.dateTime(optedOutAt, { dateStyle: "medium" }) })}
          </AlertDescription>
        </Alert>
      ) : null}
      {sharedOptOut ? (
        <Alert variant="destructive">
          <AlertDescription>{t("sharedOptOutNotice")}</AlertDescription>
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
      <OpenedQuestion
        workspaceId={membership.workspaceId}
        contactId={contact.id}
        name={contact.name}
      />
      <ContactHistory
        lastContactedAt={contact.lastContactedAt}
        warmth={warmth.get(contact.id) ?? NO_WARMTH}
        campaignItems={timeline}
        catalogItems={catalogTimeline}
        optedOutAt={optedOutAt}
      />
      {/* Read-only: a real person typed over a sample one would go with the sample data. */}
      {contact.isSample ? null : (
        <>
          <ContactSoundCloudSignals
            scope={{ workspaceId: membership.workspaceId, sessionId, now }}
            contactId={contact.id}
            profileUrl={contact.soundcloudUrl}
          />
          <Disclosure
            heading={<h2 className="font-pixel text-xl">{t("form.editHeading")}</h2>}
            note={t("form.editNote")}
            // The notices above send the artist to these fields.
            defaultOpen={query.merged === "1" || contact.emailBouncedAt !== null}
          >
            <ContactForm
              action={updateContactAction.bind(null, contact.id)}
              initial={formValues(contact)}
              initialAvatarUrl={contact.soundcloudAvatarUrl}
              options={await contactFormOptions()}
              mode="edit"
            />
          </Disclosure>
          <ContactCatalog workspaceId={membership.workspaceId} contactId={contact.id} />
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

/** The person's catalog line, with what the artist can change for them. */
async function ContactCatalog({
  workspaceId,
  contactId,
}: {
  workspaceId: string;
  contactId: string;
}) {
  const [status, names, t, format, timeZone] = await Promise.all([
    catalogStatusOf(workspaceId, contactId),
    planNames(),
    getTranslations("contacts.catalog"),
    getArtistFormatter(),
    getWorkspaceTimeZone(workspaceId),
  ]);
  if (!status) return null;
  const date = status.endsAt ? format.dateTime(status.endsAt, { dateStyle: "medium" }) : null;
  const reason = status.closedReason;
  return (
    <CatalogBox
      planName={status.planIncludes ? null : names[lowestPlanWith("catalog")]}
      personalCopy={isPersonalCopy()}
      status={{
        inEmails: status.inEmails,
        open: reason === null,
        closedText:
          reason === null
            ? null
            : reason === "ended"
              ? t("closed.ended", { date: date ?? "" })
              : t(`closed.${reason}`),
        turnedOff: status.turnedOff,
      }}
      endedOn={reason === null && date ? t("endsOn", { date }) : null}
      endsOnValue={status.endsAt ? localDateIn(status.endsAt, timeZone) : ""}
      turnOff={setCatalogTurnedOffAction.bind(null, contactId, true)}
      turnOn={setCatalogTurnedOffAction.bind(null, contactId, false)}
      saveEnd={setCatalogEndAction.bind(null, contactId)}
      copyLink={copyCatalogLinkAction.bind(null, contactId)}
      newLink={newCatalogLinkAction.bind(null, contactId)}
    />
  );
}
