import "server-only";
import { and, eq } from "drizzle-orm";
import { env } from "@/lib/env";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import { campaign, campaignRecipient, message, workspace } from "@/server/db/schema";
import { listenPageUrl, renderForDelivery } from "@/server/domain/merge-fields";
import {
  appendOptOutFooter,
  listUnsubscribeHeaders,
  optOutPageUrl,
} from "@/server/domain/unsubscribe";
import { sendTestEmail, type TestEmailResult } from "./email-account";

/*
 * "Send this message to myself" (maintainer request, 2026-12-17). No provider
 * says in advance where an email will land, so the honest check is the
 * artist's own inbox: the exact subject, body, opt-out line and headers a
 * recipient would get, through the same mail account. The link is on the
 * real web address but carries a fresh token that is never stored, so it
 * opens the "unavailable" page and nothing is counted for the recipient.
 */

export type SelfTestResult = TestEmailResult | { ok: false; error: "not_found" | "not_email" };

async function loadMessage(workspaceId: string, messageId: string) {
  const [row] = await db()
    .select({
      subject: message.subject,
      body: message.body,
      channel: campaignRecipient.channel,
      isSample: campaign.isSample,
      mailingAddress: workspace.mailingAddress,
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .innerJoin(workspace, eq(workspace.id, message.workspaceId))
    .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)));
  return row ?? null;
}

export async function sendMessageToSelf(
  workspaceId: string,
  member: { userId: string; email: string; name: string },
  messageId: string,
  now: Date = new Date(),
): Promise<SelfTestResult> {
  const row = await loadMessage(workspaceId, messageId);
  // Sample data sends nothing, not even to the artist.
  if (!row || row.body === null || row.isSample) return { ok: false, error: "not_found" };
  if (row.channel !== "email" || row.subject === null) return { ok: false, error: "not_email" };

  const appUrl = env().APP_URL;
  const { token } = generateListenToken();
  const rendered = renderForDelivery(row.body, listenPageUrl(appUrl, token));
  if (!rendered.ok) return { ok: false, error: "not_found" };
  const subject = row.subject;
  const mailingAddress = row.mailingAddress;

  return sendTestEmail(
    workspaceId,
    member,
    (account) => {
      const headers = listUnsubscribeHeaders(appUrl, token, account.listUnsubscribeHeader);
      return {
        subject,
        body: appendOptOutFooter(rendered.body, {
          line: account.optOutLine,
          url: optOutPageUrl(appUrl, token),
          mailingAddress,
        }),
        ...(headers.ok ? { headers: headers.headers } : {}),
      };
    },
    now,
  );
}
