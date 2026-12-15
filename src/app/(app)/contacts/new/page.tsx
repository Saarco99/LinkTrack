import { PageTitle } from "@/components/page-title";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { createContactAction } from "../actions";
import { ContactForm, emptyContactValues } from "../contact-form";
import { contactFormOptions } from "../form-options";

export default async function NewContactPage() {
  const t = await getTranslations();
  return (
    <>
      <PageTitle tagline="contactNew">{t("contacts.form.createTitle")}</PageTitle>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <NewContactForm />
      </Suspense>
    </>
  );
}

async function NewContactForm() {
  await requireMember();
  return (
    <ContactForm
      action={createContactAction}
      initial={emptyContactValues}
      options={await contactFormOptions({ timezone: null })}
      mode="create"
    />
  );
}
