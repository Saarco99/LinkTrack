import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { releaseTrackBounds } from "@/server/domain/release-order";
import { listTracksForRelease } from "@/server/repositories/releases";
import { createReleaseAction } from "../actions";
import { ReleaseEditor } from "../release-editor";

export default async function NewReleasePage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/tracks/releases"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          ← {t("releases.backToList")}
        </Link>
        <PageTitle tagline="releaseNew">{t("releases.createTitle")}</PageTitle>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <NewRelease />
      </Suspense>
    </>
  );
}

async function NewRelease() {
  const [{ membership }, t] = await Promise.all([requireMember(), getTranslations("releases")]);
  const library = await listTracksForRelease(membership.workspaceId);
  if (library.length < releaseTrackBounds.min) {
    return (
      <EmptyState
        action={
          <Link href="/tracks/new" className={buttonVariants()}>
            {t("addTrack")}
          </Link>
        }
      >
        {t("needTracks")}
      </EmptyState>
    );
  }
  return (
    <ReleaseEditor
      action={createReleaseAction}
      initial={{ title: "", tracks: [] }}
      library={library}
      mode="create"
    />
  );
}
