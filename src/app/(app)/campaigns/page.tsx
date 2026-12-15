import { PageTitle } from "@/components/page-title";
import { EmptyState } from "@/components/pixel/empty-state";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listCampaigns } from "@/server/repositories/campaigns";
import { trackLabel } from "./labels";
import { StateCounts } from "./state-counts";

export default async function CampaignsPage() {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle tagline="campaigns">{t("campaigns.title")}</PageTitle>
        <div className="flex gap-2">
          <Link href="/campaigns/presets" className={buttonVariants({ variant: "outline" })}>
            {t("campaigns.presetsButton")}
          </Link>
          <Link href="/campaigns/new" className={buttonVariants()}>
            {t("campaigns.new")}
          </Link>
        </div>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">{t("common.loading")}</p>}>
        <CampaignList />
      </Suspense>
    </>
  );
}

async function CampaignList() {
  const [{ membership }, t, format] = await Promise.all([
    requireMember(),
    getTranslations("campaigns"),
    getFormatter(),
  ]);
  const campaigns = await listCampaigns(membership.workspaceId);
  if (campaigns.length === 0) return <EmptyState>{t("empty")}</EmptyState>;

  return (
    <div className="overflow-x-auto pixel-box border">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.name")}
            </th>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.track")}
            </th>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.messages")}
            </th>
            <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
              {t("columns.created")}
            </th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((campaign) => (
            <tr key={campaign.id} className="border-t border-border align-top">
              <td className="px-4 py-2">
                <Link href={`/campaigns/${campaign.id}`} className="font-medium hover:underline">
                  {campaign.name}
                </Link>
                <Badge variant="outline" className="ms-2">
                  {t(`status.${campaign.status}`)}
                </Badge>
              </td>
              <td className="px-4 py-2">
                {trackLabel(campaign.trackTitle, campaign.trackVersion)}
              </td>
              <td className="px-4 py-2">
                {campaign.recipients === 0 ? (
                  <span className="text-muted-foreground">{t("noRecipients")}</span>
                ) : (
                  <StateCounts states={campaign.states} />
                )}
              </td>
              <td className="px-4 py-2 whitespace-nowrap">
                {format.dateTime(campaign.createdAt, { dateStyle: "medium" })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
