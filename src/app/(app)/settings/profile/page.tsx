import { PageTitle } from "@/components/page-title";
import { PageLoading } from "@/components/pixel/page-loading";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { PictureEditor } from "./picture-editor";
import { ProfileForm } from "./profile-form";

export default async function ProfilePage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-1">
        <PageTitle tagline="profile">{t("profile.title")}</PageTitle>
        <p className="text-muted-foreground">{t("profile.description")}</p>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <ProfileContent />
      </Suspense>
    </>
  );
}

async function ProfileContent() {
  const { user, membership } = await requireMember();
  const [profile, pictureId] = await Promise.all([
    getArtistProfile(membership.workspaceId),
    getArtistPictureId(membership.workspaceId),
  ]);
  const links = profile?.links ?? {};
  // Until the profile is saved, the account name is the best guess.
  const displayName = profile?.displayName ?? user.name;
  return (
    <>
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
    </>
  );
}
