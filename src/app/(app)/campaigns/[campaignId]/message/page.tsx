import { z } from "zod";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/server/auth/session";
import { env } from "@/lib/env";
import { detectProvider } from "@/server/domain/email-providers";
import { getCampaign, listCampaignRecipients } from "@/server/repositories/campaigns";
import { saveTemplateAction } from "../../actions";
import { ComposeForm } from "./compose-form";

async function MessageStep({
  params,
}: Pick<PageProps<"/campaigns/[campaignId]/message">, "params">) {
  const [{ campaignId }, { membership }, t] = await Promise.all([
    params,
    requireMember(),
    getTranslations("campaigns.message"),
  ]);
  if (!z.uuid().safeParse(campaignId).success) notFound();
  const campaign = await getCampaign(membership.workspaceId, campaignId);
  if (!campaign) notFound();
  const recipients = (await listCampaignRecipients(membership.workspaceId, campaignId)).filter(
    (recipient) => recipient.kind === "initial",
  );

  // A starting point the artist rewrites; merge fields are passed in as values
  // because braces are syntax in translated messages.
  const initial =
    campaign.subjectTemplate === null
      ? {
          subject: t("defaultSubject", { track: "{{track}}" }),
          body: t("defaultBody", {
            firstName: "{{first_name}}",
            track: "{{track}}",
            listenLink: "{{listen_link}}",
            artist: "{{artist}}",
          }),
        }
      : { subject: campaign.subjectTemplate, body: campaign.bodyTemplate };

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-2xl text-sm text-muted-foreground">{t("intro")}</p>
      <ComposeForm
        action={saveTemplateAction.bind(null, campaignId)}
        initial={initial}
        saved={campaign.subjectTemplate !== null}
        reviewHref={`/campaigns/${campaignId}/review`}
        recipientCount={recipients.length}
        soundcloudLink={campaign.trackHasSoundCloudLink}
        inboxCheckSettings={{
          sender: {
            fromEmail: campaign.accountFromEmail ?? "",
            provider: detectProvider(campaign.accountFromEmail ?? "") ?? "custom",
            dailyCap: campaign.accountPace?.dailyCap ?? 50,
            paceMinSeconds: campaign.accountPace?.minSeconds ?? 30,
            newlyConnected: campaign.accountNewlyConnected,
          },
          appUrl: env().APP_URL,
          listUnsubscribeHeader: campaign.accountListUnsubscribeHeader ?? false,
          optOutLine: campaign.optOutLine,
          campaignMessageCount: recipients.length,
        }}
      />
    </div>
  );
}

export default async function MessagePage({
  params,
}: PageProps<"/campaigns/[campaignId]/message">) {
  const t = await getTranslations("common");
  return (
    <Suspense fallback={<p className="text-muted-foreground">{t("loading")}</p>}>
      <MessageStep params={params} />
    </Suspense>
  );
}
