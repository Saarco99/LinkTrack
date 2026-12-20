import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { GuideContent } from "@/components/guide/guide-content";
import { PageTitle } from "@/components/page-title";
import { buttonVariants } from "@/components/ui/button";
import { cleanPagePath } from "@/server/domain/support-tickets";

// Waits for the whole guide, so links to one of its parts land there.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("guide");
  return { title: t("metaTitle") };
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The same manual as the public /guide, inside the app, with a way to report a problem. */
export default async function HelpPage({ searchParams }: PageProps<"/help">) {
  const from = cleanPagePath(first((await searchParams).from));
  const [t, tickets] = await Promise.all([getTranslations("guide"), getTranslations("tickets")]);
  const reportHref = from?.startsWith("/")
    ? `/help/report?${new URLSearchParams({ from }).toString()}`
    : "/help/report";
  return (
    <>
      <PageTitle tagline="guide">{t("title")}</PageTitle>
      <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
      <section
        aria-labelledby="report-problem"
        className="flex max-w-3xl flex-col gap-3 pixel-box border bg-card p-4 sm:flex-row sm:items-center"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="report-problem" className="font-pixel text-lg text-signal">
            {tickets("helpCardHeading")}
          </h2>
          <p className="text-sm text-muted-foreground">{tickets("helpCardText")}</p>
        </div>
        <Link href={reportHref} className={buttonVariants({ variant: "outline" })}>
          {tickets("helpCardLink")}
        </Link>
      </section>
      <GuideContent emailHelpHref="/help/email" />
    </>
  );
}
