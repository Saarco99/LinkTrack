import { AddToHomeSection } from "@/components/add-to-home/add-to-home";
import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { timeZoneChoices } from "@/server/domain/artist-time-zone";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { PictureEditor } from "./picture-editor";
import { ProfileForm } from "./profile-form";
import { SoundCloudSection } from "./soundcloud-section";
import { TimeZoneForm } from "./time-zone-form";

export default async function ProfilePage({ searchParams }: PageProps<"/settings/profile">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-1">
        <PageTitle tagline="profile">{t("profile.title")}</PageTitle>
        <p className="text-muted-foreground">{t("profile.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <ProfileContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ProfileContent({
  searchParams,
}: Pick<PageProps<"/settings/profile">, "searchParams">) {
  const [{ user, membership, sessionId }, query] = await Promise.all([
    requireMember(),
    searchParams,
  ]);
  const [profile, pictureId, timeZone] = await Promise.all([
    getArtistProfile(membership.workspaceId),
    getArtistPictureId(membership.workspaceId),
    getWorkspaceTimeZone(membership.workspaceId),
  ]);
  const links = profile?.links ?? {};
  // Until the profile is saved, the account name is the best guess.
  const displayName = profile?.displayName ?? user.name;
  // "Now" for the SoundCloud results, which last 12 hours.
  await io();
  return (
    <>
      <AddToHomeSection />
      <PictureEditor name={displayName} pictureId={pictureId} />
      <ProfileForm
        initial={{
          displayName,
          bio: profile?.bio ?? "",
          signature: profile?.signature ?? "",
          soundcloud: links.soundcloud ?? "",
          instagram: links.instagram ?? "",
          spotify: links.spotify ?? "",
          beatport: links.beatport ?? "",
          bandcamp: links.bandcamp ?? "",
          website: links.website ?? "",
        }}
      />
      <TimeZoneForm
        current={timeZone}
        canChange={membership.role === "owner"}
        // Listed here, not in the browser, whose list can differ and break hydration.
        choices={timeZoneChoices(Intl.supportedValuesOf("timeZone"), timeZone)}
      />
      <SoundCloudSection
        workspaceId={membership.workspaceId}
        sessionId={sessionId}
        outcome={query.soundcloud}
        now={new Date()}
      />
    </>
  );
}
