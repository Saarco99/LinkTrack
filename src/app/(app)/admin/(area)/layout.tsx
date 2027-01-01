import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/page-title";
import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth/admin";
import { isPersonalCopy } from "@/server/services/licence";
import { AdminTabs } from "./admin-tabs";

// Every page and action under /admin checks requireAdmin() itself as well:
// a layout is not re-rendered on every navigation, so it is never the only check.
// Admin pages block until the access check is done: a refused visitor gets a
// real 404, and no part of the area streams out before requireAdmin() runs.
export const instant = false;

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireAdmin();
  const t = await getTranslations("admin");
  return (
    <>
      <PageTitle tagline="admin">{t("title")}</PageTitle>
      <AdminTabs showPlans={!isPersonalCopy()} showArtistPages={env().ARTIST_PAGES !== "off"} />
      {children}
    </>
  );
}
