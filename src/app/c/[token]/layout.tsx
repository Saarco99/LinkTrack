import { getTranslations } from "next-intl/server";
import { PressNotice } from "@/components/press-notice";
import type { Viewport } from "next";
import { connection } from "next/server";
import { ClientMessages } from "@/components/client-messages";
import { LookStyle } from "@/components/listen/look-style";
import { OwnLookPage } from "@/components/listen/own-look-page";
import { pageColorOf } from "@/server/domain/listening-look";
import { lookOfCatalogToken } from "@/server/services/listening-look";

/** No static shell, for the CSP nonce, like the listening pages (see /l/[token]/layout). */
export const instant = false;

export async function generateViewport({
  params,
}: Pick<LayoutProps<"/c/[token]">, "params">): Promise<Viewport> {
  await connection();
  return { themeColor: pageColorOf(await lookOfCatalogToken((await params).token)) };
}

/** The artist's look while the plan has it; a closed catalog gets LinkTrack's own. */
export default async function CatalogLayout({ children, params }: LayoutProps<"/c/[token]">) {
  await connection();
  const { token } = await params;
  const t = await getTranslations("forms");
  return (
    <>
      <OwnLookPage />
      <LookStyle look={await lookOfCatalogToken(token)} withBackdrop />
      <PressNotice text={t("noAnswer")} />
      <ClientMessages area="catalog">{children}</ClientMessages>
    </>
  );
}
