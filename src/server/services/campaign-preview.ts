import "server-only";
import {
  getPreviewRows,
  type PreviewRecipientRow,
  type PreviewRows,
} from "@/server/repositories/campaigns";
import { catalogLinesFor } from "./catalog";

/** One person in the composer's preview, as the browser gets it. */
export interface PreviewRecipient extends Omit<PreviewRecipientRow, "contactId"> {
  /** The line their first message gets with the catalog link, or null when it does not go to them. */
  catalogLine: string | null;
}

export interface PreviewData extends Omit<PreviewRows, "recipients"> {
  recipients: PreviewRecipient[];
}

/** What the composer shows each recipient while the artist types, with their catalog line. */
export async function loadPreviewData(
  workspaceId: string,
  campaignId: string,
): Promise<PreviewData | null> {
  const rows = await getPreviewRows(workspaceId, campaignId);
  if (!rows) return null;
  const lines = await catalogLinesFor(
    workspaceId,
    rows.recipients.map((row) => row.contactId),
  );
  return {
    ...rows,
    recipients: rows.recipients.map(({ contactId, ...recipient }) => ({
      ...recipient,
      catalogLine: lines.get(contactId) ?? null,
    })),
  };
}
