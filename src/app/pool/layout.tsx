import { getTranslations } from "next-intl/server";
import { PressNotice } from "@/components/press-notice";
import type { Metadata } from "next";
import { ClientMessages } from "@/components/client-messages";
import { TellVisit } from "@/components/notifications/tell-visit";
import { requireInbox, type CurrentListener } from "@/server/auth/session";
import { countNew } from "@/server/services/pool-news";
import { getArtistPictureId } from "@/server/repositories/artist-picture";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { hasArtistPages } from "@/server/services/artist-page-editor";
import { PoolNav, type PoolKinds } from "./pool-nav";

/** Tracks in the pool are for signed-in listeners, never for a search engine. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

// Pages wait for the check below, so that somebody who may not be here gets
// "Page not found" and no part of the pool before it.
export const instant = false;

/** Somebody whose pool closed still has its place: it says so, and leads to what they kept. */
const kindsOf = ({ open, inPrivatePools }: CurrentListener): PoolKinds => ({
  hasFeed: open || !inPrivatePools,
  hasPrivate: inPrivatePools,
});

/**
 * The listener side (ADR-0007), and the inbox, which an artist also has without it.
 * A layout is not rendered on every visit, so each page checks as well.
 */
export default async function PoolLayout({ children }: LayoutProps<"/pool">) {
  const { user, workspaceId, listener, sessionId, sentToYou } = await requireInbox();
  const [t, count, artist, pictureId, hasArtistPage] = await Promise.all([
    getTranslations("forms"),
    countNew({ userId: user.id, workspaceId }),
    workspaceId === null ? null : getArtistProfile(workspaceId),
    workspaceId === null ? null : getArtistPictureId(workspaceId),
    workspaceId !== null && hasArtistPages(workspaceId),
  ]);
  // An artist has the same name and picture here as in the artist app.
  const name = workspaceId === null ? listener?.profile?.publicName : artist?.displayName;
  return (
    <ClientMessages area="pool">
      <PressNotice text={t("noAnswer")} />
      <div data-pool className="flex flex-1 flex-col md:flex-row">
        <TellVisit sessionId={sessionId} />
        <PoolNav
          userId={user.id}
          name={name ?? user.name}
          pictureId={pictureId}
          count={count}
          isArtist={workspaceId !== null}
          kinds={listener && kindsOf(listener)}
          hasArtistPage={hasArtistPage}
          hasSentToYou={sentToYou === "on"}
        />
        <main className="page-enter mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col gap-8 px-5 pt-8 pb-28 md:pt-10 md:pb-10">
          {children}
        </main>
      </div>
    </ClientMessages>
  );
}
