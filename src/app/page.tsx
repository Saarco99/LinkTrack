import { PageTitle } from "@/components/page-title";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { LogoMark } from "@/components/brand/logo";
import { LeakFinderSection } from "@/components/landing/leak-finder-section";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { PublicShell } from "@/components/public/public-shell";
import { HiddenOnPersonalCopy } from "@/components/public/hidden-on-personal-copy";
import { buttonVariants } from "@/components/ui/button";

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
  { key: "features", href: "/features", icon: "disc" },
  { key: "plans", href: "/plans", icon: "upload" },
] as const satisfies readonly { key: string; href: string; icon: PixelIconName }[];

export default async function HomePage() {
  const t = await getTranslations("home");
  const landing = await getTranslations("landing");
  return (
    <PublicShell current="home">
      <section className="flex max-w-2xl flex-col gap-6 py-6 md:py-10">
        <LogoMark className="size-14" />
        <PageTitle tagline="landing" size="lg">
          {t("title")}
        </PageTitle>
        <p className="text-lg text-muted-foreground">{t("tagline")}</p>
        <div className="flex flex-wrap gap-3">
          <Link href="/sign-in" className={buttonVariants({ size: "lg" })}>
            {t("signIn")}
          </Link>
          <Link href="/sign-up" className={buttonVariants({ variant: "secondary", size: "lg" })}>
            {t("signUp")}
          </Link>
        </div>
      </section>

      <Suspense fallback={null}>
        <LeakFinderSection />
      </Suspense>

      <section aria-labelledby="capabilities-title" className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h2 id="capabilities-title" className="font-pixel text-3xl text-balance">
            {landing("capabilitiesHeading")}
          </h2>
          <p className="max-w-2xl text-muted-foreground">{landing("capabilitiesIntro")}</p>
        </div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map(({ key, icon }) => (
            <li key={key} className="pixel-box flex flex-col gap-2 border bg-card p-5">
              <PixelIcon name={icon} className="size-6 text-primary" />
              <h3 className="font-pixel text-lg">{landing(`capabilities.${key}.title`)}</h3>
              <p className="text-sm text-muted-foreground">{landing(`capabilities.${key}.body`)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="learn-title" className="flex flex-col gap-5">
        <h2 id="learn-title" className="font-pixel text-3xl text-balance">
          {landing("learnHeading")}
        </h2>
        <ul className="grid gap-4 md:grid-cols-3">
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
    </PublicShell>
  );
}
