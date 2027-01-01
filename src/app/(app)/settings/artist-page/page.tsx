import { io } from "next/cache";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { StepGuardProvider } from "@/app/(app)/campaigns/step-guard";
import { ActionForm } from "@/components/action-form";
import { PageTitle } from "@/components/page-title";
import { PendingButton } from "@/components/pending-button";
import { PageLoading } from "@/components/pixel/page-loading";
import { env } from "@/lib/env";
import { requireMember } from "@/server/auth/session";
import { pagePath } from "@/server/domain/artist-page/view";
import {
  hasArtistPages,
  loadPageEditor,
  mustConfirmEmail,
} from "@/server/services/artist-page-editor";
import { startPageAction } from "./actions";
import { PageEditor } from "./page-editor";

export default async function ArtistPageSettings() {
  const t = await getTranslations();
  return (
    <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
      <ArtistPageContent />
    </Suspense>
  );
}

async function ArtistPageContent() {
  const [t, { user, membership }] = await Promise.all([
    getTranslations("artistPage"),
    requireMember(),
  ]);
  if (!(await hasArtistPages(membership.workspaceId))) notFound();
  // "Now" for what shows today.
  await io();
  const now = new Date();
  const editor = await loadPageEditor(membership.workspaceId, now);
  const heading = (
    <div className="flex flex-col gap-1">
      <PageTitle tagline="artistPage">{t("editor.title")}</PageTitle>
      <p className="max-w-prose text-muted-foreground">{t("editor.description")}</p>
    </div>
  );
  if (!editor) {
    return (
      <>
        {heading}
        <section
          aria-labelledby="start-heading"
          className="flex max-w-prose flex-col items-start gap-4 pixel-box border bg-card p-5"
        >
          <h2 id="start-heading" className="font-pixel text-xl">
            {t("start.heading")}
          </h2>
          <p>{t("start.what")}</p>
          <p>{t("start.public")}</p>
          <ActionForm action={startPageAction}>
            <PendingButton size="lg">{t("start.button")}</PendingButton>
          </ActionForm>
        </section>
      </>
    );
  }
  const { origin, host } = new URL(env().APP_URL);
  return (
    <>
      {heading}
      <StepGuardProvider>
        <PageEditor
          data={editor}
          now={now}
          site={{ host, pageUrl: origin + pagePath(editor.page.address) }}
          mustConfirm={mustConfirmEmail(user)}
        />
      </StepGuardProvider>
    </>
  );
}
