import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { PublicShell } from "@/components/public/public-shell";
import { buttonVariants } from "@/components/ui/button";
import { messageList } from "@/lib/message-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("features");
  return { title: t("metaTitle") };
}

/** Only features that are built: see docs/WHY_LINKTRACK.md before adding one. */
const SECTIONS = [
  "privateLinks",
  "honestStats",
  "ownEmail",
  "deliverability",
  "approval",
  "noTrackers",
  "respect",
  "byHand",
  "artists",
  "yours",
] as const;

export default async function FeaturesPage() {
  const t = await getTranslations("features");
  const site = await getTranslations("publicSite");
  return (
    <PublicShell current="features">
      <div className="flex flex-col gap-4">
        <PageTitle tagline="features">{t("title")}</PageTitle>
        <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        {SECTIONS.map((section) => (
          <section
            key={section}
            aria-labelledby={`${section}-title`}
            className="pixel-box flex flex-col gap-3 border bg-card p-5"
          >
            <h2 id={`${section}-title`} className="font-pixel text-xl text-balance">
              {t(`sections.${section}.title`)}
            </h2>
            <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
              {messageList(t.raw(`sections.${section}.points`)).map((point, index) => (
                <li key={index} className="flex gap-2">
                  <span aria-hidden className="text-primary">
                    ▸
                  </span>
                  <span className="min-w-0">{point}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <section aria-labelledby="not-yet-title" className="flex flex-col gap-3">
        <h2 id="not-yet-title" className="font-pixel text-xl text-signal">
          {t("notYetHeading")}
        </h2>
        <ul className="flex max-w-3xl flex-col gap-2 text-sm text-muted-foreground">
          {messageList(t.raw("notYet")).map((point, index) => (
            <li key={index}>{point}</li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap gap-3">
        <Link href="/guide" className={buttonVariants({ size: "lg" })}>
          {site("guide")}
        </Link>
        <Link href="/plans" className={buttonVariants({ variant: "secondary", size: "lg" })}>
          {site("plans")}
        </Link>
      </div>
    </PublicShell>
  );
}
