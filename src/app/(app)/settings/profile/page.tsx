import { PageTitle } from "@/components/page-title";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { requireMember } from "@/server/auth/session";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { ProfileForm } from "./profile-form";

export default async function ProfilePage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-1">
        <PageTitle tagline="profile">{t("profile.title")}</PageTitle>
        <p className="text-muted-foreground">{t("profile.description")}</p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <ProfileContent />
      </Suspense>
    </>
  );
}

async function ProfileContent() {
  const { user, membership } = await requireMember();
  const profile = await getArtistProfile(membership.workspaceId);
  const links = profile?.links ?? {};
  return (
    <ProfileForm
      initial={{
        // Until the profile is saved, the account name is the best guess.
        displayName: profile?.displayName ?? user.name,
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
  );
}
