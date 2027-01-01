import type { Metadata } from "next";
import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { LogoMark } from "@/components/brand/logo";
import { LaunchVideo } from "@/components/landing/launch-video";
import { LeakFinderSection } from "@/components/landing/leak-finder-section";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { AboutThisSite } from "@/components/public/about-this-site";
import { AnswerLinks } from "@/components/public/answer-links";
import { DoorsOr } from "@/components/public/pool-invite";
import { PublicShell } from "@/components/public/public-shell";
import { HiddenOnPersonalCopy } from "@/components/public/hidden-on-personal-copy";
import { buttonVariants } from "@/components/ui/button";
import { publicMetadata } from "@/lib/public-metadata";

const CAPABILITIES = [
  { key: "privateLinks", icon: "shield" },
  { key: "stats", icon: "headphones" },
  { key: "ownEmail", icon: "mail" },
  { key: "approval", icon: "check" },
  { key: "byHand", icon: "send" },
  { key: "report", icon: "users" },
] as const satisfies readonly { key: string; icon: PixelIconName }[];

const LEARN = [
  { key: "guide", href: "/guide", icon: "help" },
  { key: "plans", href: "/plans", icon: "upload" },
] as const satisfies readonly { key: string; href: string; icon: PixelIconName }[];

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("home");
  return publicMetadata({ path: "/", title: t("metaTitle"), description: t("metaDescription") });
}

export default async function HomePage() {
  const t = await getTranslations("home");
  const landing = await getTranslations("landing");
  const oneWayIn = (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <Link href="/sign-up" className={buttonVariants({ size: "lg" })}>
        {t("signUp")}
      </Link>
      <Link
        href="/sign-in"
        className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {t("signIn")}
      </Link>
    </div>
  );
  return (
    <PublicShell current="home">
      <section className="grid gap-10 py-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:py-10">
        <div className="flex max-w-2xl flex-col gap-6">
          <LogoMark className="size-14" />
          <PageTitle tagline="landing" size="lg">
            {t("title")}
          </PageTitle>
          <p className="text-lg text-muted-foreground">{t("tagline")}</p>
          {/* In the page from its first moment: the doors take their place only once the pool is open. */}
          <Suspense fallback={oneWayIn}>
            <DoorsOr className="sm:grid-cols-2">{oneWayIn}</DoorsOr>
          </Suspense>
        </div>
        <Suspense fallback={null}>
          <LaunchVideo />
        </Suspense>
      </section>

      <Suspense fallback={null}>
        <LeakFinderSection />
      </Suspense>

      <section aria-labelledby="capabilities-title" className="flex flex-col gap-5">
        <h2 id="capabilities-title" className="font-pixel text-3xl text-balance">
          {landing("capabilitiesHeading")}
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map(({ key, icon }) => (
            <li key={key} className="pixel-box flex gap-4 border bg-card p-5">
              <PixelIcon name={icon} className="size-7 shrink-0 text-primary" />
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="font-pixel text-lg leading-tight">
                  {landing(`capabilities.${key}.title`)}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {landing(`capabilities.${key}.line`)}
                </p>
              </div>
            </li>
          ))}
        </ul>
        <Link
          href="/features"
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          {landing("allFeatures")}
        </Link>
      </section>

      <section aria-labelledby="learn-title" className="flex flex-col gap-5">
        <h2 id="learn-title" className="font-pixel text-3xl text-balance">
          {landing("learnHeading")}
        </h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {LEARN.map(({ key, href, icon }) => {
            const item = (
              <li key={key} className="flex">
                <Link
                  href={href}
                  className="pop-hover pixel-box flex flex-1 flex-col gap-2 border bg-card p-5 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <PixelIcon name={icon} className="size-6 text-signal" />
                  <span className="font-pixel text-lg text-primary">
                    {landing(`learn.${key}.title`)}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {landing(`learn.${key}.body`)}
                  </span>
                </Link>
              </li>
            );
            return key === "plans" ? (
              <HiddenOnPersonalCopy key={key}>{item}</HiddenOnPersonalCopy>
            ) : (
              item
            );
          })}
        </ul>
      </section>

      <AnswerLinks />
      <Suspense fallback={null}>
        <AboutThisSite />
      </Suspense>
    </PublicShell>
  );
}
