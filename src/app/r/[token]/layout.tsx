import type { Viewport } from "next";
import { connection } from "next/server";
import { LookStyle } from "@/components/listen/look-style";
import { OwnLookPage } from "@/components/listen/own-look-page";
import { pageColorOf } from "@/server/domain/listening-look";
import { lookOfReportToken } from "@/server/services/listening-look";

/**
 * Like listening pages, shared reports have no static shell: the proxy gives
 * every request a CSP nonce, which Next.js can only put on scripts it renders
 * for that request.
 */
export const instant = false;

export async function generateViewport({
  params,
}: Pick<LayoutProps<"/r/[token]">, "params">): Promise<Viewport> {
  await connection();
  return { themeColor: pageColorOf(await lookOfReportToken((await params).token)) };
}

/** The artist's own colours, as on listening pages; a closed link gets LinkTrack's. */
export default async function ReportLayout({ children, params }: LayoutProps<"/r/[token]">) {
  await connection();
  const { token } = await params;
  return (
    <>
      <OwnLookPage />
      <LookStyle look={await lookOfReportToken(token)} />
      {children}
    </>
  );
}
