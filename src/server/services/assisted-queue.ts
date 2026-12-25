import "server-only";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { renderAssistedText } from "@/server/domain/assisted-queue";
import { issueAssistedCopy, type AssistedQueueError } from "@/server/repositories/assisted-queue";
import { catalogForMessage } from "./catalog";

const log = logger.child({ component: "assisted-queue" });

export type AssistedCopyResult =
  { ok: true; text: string; profileUrl: string | null } | { ok: false; error: AssistedQueueError };

/**
 * The exact text the artist pastes on SoundCloud, Trackstack, Instagram or WhatsApp, with a fresh
 * listening link. The token lives only in this text, which goes to the
 * artist's browser and is never stored or logged.
 */
export async function copyAssistedMessage(
  workspaceId: string,
  messageId: string,
  deps: { appUrl?: string; now?: Date; plansOn?: boolean } = {},
): Promise<AssistedCopyResult> {
  const grant = await issueAssistedCopy(workspaceId, messageId, deps.now);
  if (!grant.ok) {
    // Codes only: never the text, the address or the token.
    log.info("assisted copy refused", { messageId, code: grant.error });
    return grant;
  }
  const appUrl = deps.appUrl ?? env().APP_URL;
  const catalog = await catalogForMessage(
    workspaceId,
    grant.contactId,
    { kind: grant.kind, body: grant.storedBody },
    { ...deps, appUrl },
  );
  const rendered = renderAssistedText({
    storedBody: grant.storedBody,
    appUrl,
    token: grant.token,
    optOutLine: grant.optOutLine,
    catalog,
    kind: grant.kind,
  });
  if (!rendered.ok) return { ok: false, error: "invalid_message" };
  return { ok: true, text: rendered.text, profileUrl: grant.profileUrl };
}
