import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { z } from "zod";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { getContact, type ContactDetails } from "@/server/repositories/contacts";
import { eraseContactAction, setContactArchivedAction, updateContactAction } from "../actions";
import { ContactForm, type ContactFormValues } from "../contact-form";
import { contactFormOptions } from "../form-options";
import { EraseContactForm } from "./erase-contact-form";

export default async function ContactPage({ params }: PageProps<"/contacts/[contactId]">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<p className="text-muted-foreground">{t("loading")}</p>}>
      <ContactDetail params={params} />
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

async function ContactDetail({ params }: Pick<PageProps<"/contacts/[contactId]">, "params">) {
  const [{ contactId }, { membership }, t] = await Promise.all([
    params,
    requireMember(),
    getTranslations("contacts"),
  ]);
  if (!z.uuid().safeParse(contactId).success) notFound();
  const contact = await getContact(membership.workspaceId, contactId);
  if (!contact) notFound();
  const archived = contact.archivedAt !== null;

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/contacts" className="text-sm text-muted-foreground hover:text-foreground">
          ← {t("backToList")}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PageTitle tagline="contact">
            {contact.name}
            {contact.alias ? (
              <span className="text-muted-foreground"> · {contact.alias}</span>
            ) : null}
          </PageTitle>
          <form action={setContactArchivedAction.bind(null, contact.id, !archived)}>
            <Button type="submit" variant="outline">
              {archived ? t("unarchive") : t("archive")}
            </Button>
          </form>
        </div>
      </div>
      {archived ? (
        <Alert>
          <AlertDescription>{t("archivedNotice")}</AlertDescription>
        </Alert>
      ) : null}
      <ContactForm
        action={updateContactAction.bind(null, contact.id)}
        initial={formValues(contact)}
        options={await contactFormOptions({ timezone: contact.timezone })}
        mode="edit"
      />
      <EraseContactForm action={eraseContactAction.bind(null, contact.id)} name={contact.name} />
    </>
  );
}
