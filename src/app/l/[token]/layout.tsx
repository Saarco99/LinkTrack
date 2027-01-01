import { getTranslations } from "next-intl/server";
import { PressNotice } from "@/components/press-notice";
import type { Viewport } from "next";
import { connection } from "next/server";
import { ClientMessages } from "@/components/client-messages";
import { LookStyle } from "@/components/listen/look-style";
import { OwnLookPage } from "@/components/listen/own-look-page";
import { pageColorOf } from "@/server/domain/listening-look";
import { lookOfListenToken } from "@/server/services/listening-look";

/**
 * Listening pages have no static shell. The proxy gives every request a CSP
 * nonce, and Next.js can only add it to scripts it renders for that request:
 * a prerendered shell would carry framework scripts without a nonce, and the
 * strict CSP would block them. This covers every page under /l/[token].
 */
export const instant = false;

/** Phones paint the bar around the page in its own colour. */
export async function generateViewport({
  params,
}: Pick<LayoutProps<"/l/[token]">, "params">): Promise<Viewport> {
  await connection();
  return { themeColor: pageColorOf(await lookOfListenToken((await params).token)) };
}

/**
 * The artist's colours are here, before any page part streams in, so every
 * page of the link has them from its first moment. A link that is not open
 * gets LinkTrack's own look, whoever the artist is (CLAUDE.md §10).
 */
export default async function ListeningLayout({ children, params }: LayoutProps<"/l/[token]">) {
  await connection();
  const { token } = await params;
  const t = await getTranslations("forms");
  return (
    <>
      <OwnLookPage />
      <LookStyle look={await lookOfListenToken(token)} withBackdrop />
      <PressNotice text={t("noAnswer")} />
      <ClientMessages area="listen">{children}</ClientMessages>
    </>
  );
}
