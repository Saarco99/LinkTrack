import { getTranslations } from "next-intl/server";
import { PressNotice } from "@/components/press-notice";
import type { Metadata } from "next";
import { ClientMessages } from "@/components/client-messages";
import { TellVisit } from "@/components/notifications/tell-visit";
import { requireInbox } from "@/server/auth/session";
import { countNew } from "@/server/services/pool-news";
import { PoolBar } from "./pool-bar";

/** Tracks in the pool are for signed-in listeners, never for a search engine. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

// Pages wait for the check below, so that somebody who may not be here gets
// "Page not found" and no part of the pool before it.
export const instant = false;

/**
 * The listener side (ADR-0007), and the inbox, which an artist has without it.
 * A layout is not rendered on every visit, so each page checks as well.
 */
export default async function PoolLayout({ children }: LayoutProps<"/pool">) {
  const { user, workspaceId, listener, sessionId } = await requireInbox();
  const t = await getTranslations("forms");
  const count = await countNew({ userId: user.id, workspaceId });
  return (
    <ClientMessages area="pool">
      <PressNotice text={t("noAnswer")} />
      <div className="flex min-h-dvh flex-col [--pool-bar:3.25rem] md:[--pool-bar:3.75rem]">
        <TellVisit sessionId={sessionId} />
        <PoolBar count={count} isArtist={workspaceId !== null} isListener={listener !== null} />
        <main className="page-enter mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col gap-8 px-5 py-8">
          {children}
        </main>
      </div>
    </ClientMessages>
  );
}
