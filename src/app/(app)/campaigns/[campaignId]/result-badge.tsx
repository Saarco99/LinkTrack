import { getTranslations } from "next-intl/server";
import { BounceBadge } from "@/components/bounce-notice";
import { Badge } from "@/components/ui/badge";
import { messageLabel, messageLabelVariant } from "@/server/domain/message-label";
import type { CampaignRecipientView } from "@/server/repositories/campaigns";

/** What became of one message of a campaign, in the same word on every step and in Sent. */
export async function ResultBadge({ recipient }: { recipient: CampaignRecipientView }) {
  const label = messageLabel({
    state: recipient.state,
    firstViewedAt: recipient.firstViewedAt,
    plays: recipient.access?.plays ?? 0,
    replied: recipient.replied,
    bounced: recipient.bounce !== null,
  });
  if (label === "bounced") return <BounceBadge />;
  const t = await getTranslations("campaigns.states");
  return <Badge variant={messageLabelVariant(label)}>{t(label)}</Badge>;
}
