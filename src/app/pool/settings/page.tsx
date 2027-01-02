import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ARTIST_ACCOUNT } from "@/components/nav/accounts";
import { NotificationsSection } from "@/components/notifications/notifications-section";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { requireListener } from "@/server/auth/session";
import { poolsLeftBehind } from "@/server/services/private-pools";
import { getActiveMembership } from "@/server/services/workspaces";
import { ListenerForm } from "../listener-form";
import { FeedLearning } from "./feed-learning";
import { HiddenTracks } from "./hidden-tracks";
import { LeavePool } from "./leave-pool";
import { ShownToArtists } from "./shown-to-artists";
import { SignOut } from "./sign-out";
import { StartArtist } from "./start-artist";

export default async function PoolSettingsPage() {
  // Before the title: it would tell of a pool that is off.
  await requireListener();
  const [t, tCommon] = await Promise.all([
    getTranslations("pool.settings"),
    getTranslations("common"),
  ]);
  return (
    <>
      <PageTitle tagline="poolSettings">{t("title")}</PageTitle>
      <Suspense fallback={<PageLoading>{tCommon("loading")}</PageLoading>}>
        <Settings />
      </Suspense>
    </>
  );
}

async function Settings() {
  const { user, profile } = await requireListener();
  if (!profile) redirect("/pool");
  const [t, membership, pools] = await Promise.all([
    getTranslations("pool.settings"),
    getActiveMembership(user.id),
    poolsLeftBehind(user.id),
  ]);
  const isArtist = membership !== null;
  return (
    <>
      <ListenerForm initial={profile} submit={t("save")} />
      <section aria-labelledby="account" className="flex max-w-xl flex-col gap-4">
        <h2 id="account" className="font-pixel text-2xl">
          {t("account")}
        </h2>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {t("signedInAs", { email: user.email })}
        </p>
        {isArtist ? <p className="text-sm">{t("inArtistAccount")}</p> : null}
        <div className="flex flex-wrap gap-3">
          <Link
            href={isArtist ? ARTIST_ACCOUNT : "/pool/security"}
            className={buttonVariants({ variant: "outline" })}
          >
            {t(isArtist ? "openArtistAccount" : "security")}
          </Link>
          {/* A file, not a page: a plain link, so nothing fetches it ahead. */}
          <a href="/pool/my-data" download className={buttonVariants({ variant: "outline" })}>
            {t("download")}
          </a>
          {isArtist ? null : <SignOut>{t("signOut")}</SignOut>}
        </div>
      </section>
      {isArtist ? null : <NotificationsSection place="pool" />}
      <FeedLearning isOn={profile.feedLearns} />
      <HiddenTracks userId={user.id} />
      <ShownToArtists userId={user.id} />
      {isArtist ? null : <StartArtist />}
      <LeavePool isArtist={isArtist} {...pools} />
    </>
  );
}
