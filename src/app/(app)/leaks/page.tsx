import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { marksAreOn } from "@/server/services/marked-downloads";
import { LeakFinder } from "./leak-finder";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("leaks");
  return { title: t("title") };
}

export default async function LeaksPage() {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <Leaks />
    </Suspense>
  );
}

const LIMITS = ["downloadsOnly", "copyNotPerson", "shortClips", "fileDeleted"] as const;

async function Leaks() {
  await requireMember();
  // A server without the marking programs marks nothing, so it has no such page.
  if (!(await marksAreOn())) notFound();
  const t = await getTranslations("leaks");
  return (
    <>
      <div className="flex flex-col gap-4">
        <Link
          href="/tracks"
          className="tap-room self-start text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("back")}
        </Link>
        <PageTitle tagline="leaks">{t("title")}</PageTitle>
        <p className="max-w-3xl text-muted-foreground">{t("intro")}</p>
      </div>
      <LeakFinder />
      <section
        className="flex flex-col gap-2 pixel-box border p-4"
        aria-labelledby="limits-heading"
      >
        <h2 id="limits-heading" className="font-pixel text-lg text-signal">
          {t("limits.heading")}
        </h2>
        <ul className="flex max-w-3xl list-disc flex-col gap-1 ps-5 text-sm text-muted-foreground">
          {LIMITS.map((limit) => (
            <li key={limit}>{t(`limits.${limit}`)}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
