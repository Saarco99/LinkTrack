import { getTranslations } from "next-intl/server";
import { PressNotice } from "@/components/press-notice";
import { Suspense } from "react";
import { AppNav } from "@/components/app-nav";
import { PlayerProvider } from "@/components/audio/player-provider";
import { AppTexts } from "@/components/app-texts";
import { NavBarsWaiting } from "@/components/nav/nav-bars";
import { TellVisit } from "@/components/notifications/tell-visit";
import { showsAdminLink } from "@/server/auth/admin";
import {
  hasListenerSide,
  poolIsThereForSignedIn,
  privatePoolsAreThereForSignedIn,
  requireMember,
} from "@/server/auth/session";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { hasArtistPages } from "@/server/services/artist-page-editor";
import { marksAreOn } from "@/server/services/marked-downloads";
import { plansEnabled } from "@/server/services/plans";
import { sentToYouStanding } from "@/server/services/sent-to-you";
import { DeviceClock } from "./device-clock";
import { SampleDataBanner } from "./sample-data/sample-data-banner";

async function NavForMember() {
  const member = await requireMember();
  const { user, membership, sessionId } = member;
  const [
    profile,
    pictureId,
    timeZone,
    showAdmin,
    showLeaks,
    showPool,
    showPrivatePools,
    showArtistPage,
    sentToYou,
    hasListenerAccount,
  ] = await Promise.all([
    getArtistProfile(membership.workspaceId),
    getArtistPictureId(membership.workspaceId),
    getWorkspaceTimeZone(membership.workspaceId),
    showsAdminLink(user.id),
    marksAreOn(),
    poolIsThereForSignedIn(user),
    privatePoolsAreThereForSignedIn(user),
    hasArtistPages(membership.workspaceId),
    sentToYouStanding(user.id, membership.workspaceId),
    hasListenerSide(member),
  ]);
  return (
    <>
      {membership.role === "owner" ? <DeviceClock current={timeZone} /> : null}
      <TellVisit sessionId={sessionId} />
      <AppNav
        userId={user.id}
        userName={profile?.displayName ?? user.name}
        pictureId={pictureId}
        showLeaks={showLeaks}
        showPool={showPool}
        showPrivatePools={showPrivatePools}
        showInbox={sentToYou === "on"}
        hasListenerAccount={hasListenerAccount}
        showArtistPage={showArtistPage}
        showPlan={plansEnabled()}
        showAdmin={showAdmin}
      />
    </>
  );
}

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const t = await getTranslations("forms");
  return (
    <AppTexts>
      <PressNotice text={t("noAnswer")} />
      <PlayerProvider>
        <div className="flex flex-1 flex-col md:flex-row">
          {/* The placeholder reads no URL: the static shell is prerendered without one. */}
          <Suspense fallback={<NavBarsWaiting />}>
            <NavForMember />
          </Suspense>
          <main className="page-enter mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col gap-8 px-5 pt-8 pb-[calc(7rem+var(--dock-space))] md:px-10 md:pt-10 md:pb-[calc(2.5rem+var(--dock-space))]">
            <Suspense fallback={null}>
              <SampleDataBanner />
            </Suspense>
            {children}
          </main>
        </div>
      </PlayerProvider>
    </AppTexts>
  );
}
