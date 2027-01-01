import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Logo } from "@/components/brand/logo";
import { LegalPage } from "@/components/legal/legal-page";
import { HearPress } from "@/components/notifications/hear-press";
import { env } from "@/lib/env";
import { publicMetadata } from "@/lib/public-metadata";
import { getPublishedLegalPage } from "@/server/repositories/legal-pages";
import { marksAreOn } from "@/server/services/marked-downloads";
import { sentToYouIsOff } from "@/server/services/sent-to-you";
import { soundCloudEnabled } from "@/server/services/soundcloud-connect";

// Waits for the database, so a published page never flashes the built-in text.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("privacyPolicy");
  return publicMetadata({ path: "/privacy", title: t("title") });
}

const SECTIONS = [
  "account",
  "google",
  "content",
  "artistPage",
  "recipients",
  "sentToYou",
  "marks",
  "email",
  "soundcloud",
  "notifications",
  "noThirdParties",
  "keeping",
] as const;

/**
 * The instance's privacy policy for artists (PROJECT_CONTEXT §7). Public, so
 * Google's sign-in setup and new artists can read it before signing up.
 * Recipients get their own notice on each listening page.
 */
export default async function PrivacyPolicyPage() {
  await connection();
  const page = await getPublishedLegalPage("privacy");
  return page ? <LegalPage slug="privacy" page={page} /> : <BuiltInPrivacyPolicy />;
}

/** Shown until an admin publishes a privacy page of their own. */
async function BuiltInPrivacyPolicy() {
  const t = await getTranslations("privacyPolicy");
  const marks = await marksAreOn();
  const soundcloud = soundCloudEnabled();
  const sections = SECTIONS.filter(
    (section) =>
      (section !== "marks" || marks) &&
      (section !== "soundcloud" || soundcloud) &&
      (section !== "sentToYou" || !sentToYouIsOff()),
  );
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 p-6">
      <HearPress />
      <Link href="/" className="self-start">
        <Logo />
      </Link>
      <article className="flex flex-col gap-6">
        <h1 className="font-pixel text-4xl">{t("title")}</h1>
        <p>{t("intro")}</p>
        {sections.map((section) => (
          <section key={section} className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{t(`${section}.heading`)}</h2>
            <p className="text-muted-foreground">{t(`${section}.body`)}</p>
          </section>
        ))}
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t("contact.heading")}</h2>
          <Suspense fallback={null}>
            <Contact />
          </Suspense>
        </section>
      </article>
    </main>
  );
}

/** The instance mailbox when there is one; read at request time. */
async function Contact() {
  await connection();
  const t = await getTranslations("privacyPolicy.contact");
  const address = env().SYSTEM_MAIL_FROM;
  return (
    <p className="text-muted-foreground">
      {address ? t("withAddress", { address }) : t("withoutAddress")}
    </p>
  );
}
