import { PageTitle } from "@/components/page-title";
import { ListPager } from "@/components/list-pager";
import { ListSearch } from "@/components/list-search";
import { getArtistFormatter } from "@/i18n/artist-formatter";
import { firstParam, listAddress } from "@/lib/list-address";
import { EmptyState } from "@/components/pixel/empty-state";
import { PageLoading } from "@/components/pixel/page-loading";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/server/auth/session";
import { listCampaigns } from "@/server/repositories/campaigns";
import { CopyCampaign } from "./copy-campaign";
import { copyCampaignAction } from "./actions";
import { trackLabel } from "./labels";
import { StateCounts } from "./state-counts";
import { SampleBadge } from "../sample-data/sample-badge";

export default async function CampaignsPage({ searchParams }: PageProps<"/campaigns">) {
  const t = await getTranslations();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <PageTitle tagline="campaigns">{t("campaigns.title")}</PageTitle>
        <div className="flex flex-wrap gap-2">
          <Link href="/campaigns/templates" className={buttonVariants({ variant: "outline" })}>
            {t("campaigns.templatesButton")}
          </Link>
          <Link href="/campaigns/presets" className={buttonVariants({ variant: "outline" })}>
            {t("campaigns.presetsButton")}
          </Link>
          <Link href="/campaigns/new" className={buttonVariants()}>
            {t("campaigns.new")}
          </Link>
        </div>
      </div>
      <Suspense fallback={<PageLoading>{t("common.loading")}</PageLoading>}>
        <CampaignList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function CampaignList({ searchParams }: Pick<PageProps<"/campaigns">, "searchParams">) {
  const [params, { membership }, t, format] = await Promise.all([
    searchParams,
    requireMember(),
    getTranslations("campaigns"),
    getArtistFormatter(),
  ]);
  const query = firstParam(params.q)?.trim().slice(0, 200) ?? "";
  const { campaigns, pages } = await listCampaigns(membership.workspaceId, {
    query,
    page: Number(firstParam(params.page) ?? 1),
  });
  if (campaigns.length === 0 && !query) {
    return (
      <EmptyState
        action={
          <Link href="/campaigns/new" className={buttonVariants()}>
            {t("emptyAdd")}
          </Link>
        }
      >
        {t("empty")}
      </EmptyState>
    );
  }

  const search = <ListSearch action="/campaigns" label={t("search")} query={query} />;
  if (campaigns.length === 0) {
    return (
      <>
        {search}
        <EmptyState>{t("emptySearch")}</EmptyState>
      </>
    );
  }

  return (
    <>
      {/* A list that fits on one page is quicker to read than to search. */}
      {pages.pageCount > 1 || query ? search : null}
      {/* Phones get one card per campaign: a four-column table would scroll sideways. */}
      <ul aria-label={t("listLabel")} className="flex flex-col gap-3 md:hidden">
        {campaigns.map((campaign) => (
          <li key={campaign.id} className="flex flex-col gap-2 pixel-box border p-4">
            <div className="flex items-start justify-between gap-3">
              <Link
                href={`/campaigns/${campaign.id}`}
                className="tap-room min-w-0 font-medium break-words hover:underline"
              >
                {campaign.name}
              </Link>
              <div className="flex shrink-0 gap-1">
                {campaign.isSample ? <SampleBadge /> : null}
                <Badge variant="outline">{t(`status.${campaign.status}`)}</Badge>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {t("cardMeta", {
                track: trackLabel(campaign.trackTitle, campaign.trackVersion),
                date: format.dateTime(campaign.createdAt, { dateStyle: "medium" }),
              })}{" "}
              {/* Not beside the state: both together leave a phone no room for the name. */}
              {campaign.isRelease ? <Badge variant="secondary">{t("releaseBadge")}</Badge> : null}
            </p>
            {campaign.recipients === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noRecipients")}</p>
            ) : (
              <StateCounts states={campaign.states} />
            )}
            {campaign.isSample ? null : (
              <div>
                <CopyCampaign
                  action={copyCampaignAction.bind(null, campaign.id)}
                  campaignId={campaign.id}
                  campaignName={campaign.name}
                  labelled
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto pixel-box border md:block">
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
              <th scope="col" className="px-4 py-2 text-start font-pixel font-normal">
                <span className="sr-only">{t("columns.actions")}</span>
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
                  {campaign.isSample ? (
                    <span className="ms-2">
                      <SampleBadge />
                    </span>
                  ) : null}
                </td>
                <td className="px-4 py-2">
                  {trackLabel(campaign.trackTitle, campaign.trackVersion)}
                  {campaign.isRelease ? (
                    <Badge variant="secondary" className="ms-2">
                      {t("releaseBadge")}
                    </Badge>
                  ) : null}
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
                <td className="px-4 py-2 text-end">
                  {campaign.isSample ? null : (
                    <CopyCampaign
                      action={copyCampaignAction.bind(null, campaign.id)}
                      campaignId={campaign.id}
                      campaignName={campaign.name}
                      labelled
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ListPager window={pages} hrefFor={(page) => listAddress("/campaigns", { q: query, page })} />
    </>
  );
}
