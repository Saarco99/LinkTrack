import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { PageLoading } from "@/components/pixel/page-loading";
import { requireMember } from "@/server/auth/session";
import { getCampaign, listCampaignRecipients } from "@/server/repositories/campaigns";

/** Opens the campaign at the step that needs the artist next. */
async function CampaignEntry({
  params,
}: Pick<PageProps<"/campaigns/[campaignId]">, "params">): Promise<null> {
  const [{ campaignId }, { membership }] = await Promise.all([params, requireMember()]);
  if (!z.uuid().safeParse(campaignId).success) notFound();
  const campaign = await getCampaign(membership.workspaceId, campaignId);
  if (!campaign) notFound();
  const recipients = await listCampaignRecipients(membership.workspaceId, campaignId);
  if (recipients.length === 0) redirect(`/campaigns/${campaignId}/recipients`);
  if (campaign.subjectTemplate === null) redirect(`/campaigns/${campaignId}/message`);
  redirect(`/campaigns/${campaignId}/review`);
}

export default async function CampaignPage({ params }: PageProps<"/campaigns/[campaignId]">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<PageLoading>{t("loading")}</PageLoading>}>
      <CampaignEntry params={params} />
    </Suspense>
  );
}
