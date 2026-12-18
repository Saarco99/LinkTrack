import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { optOutLineWith, resolveOptOutLine } from "@/server/domain/deliverability-settings";

/**
 * The translated default opt-out wording, with the link placeholder. Emails
 * go out from the worker, which has no request locale: an instance runs one
 * language for now, so the default locale decides.
 */
export function defaultOptOutLine(): string {
  const t = createTranslator({ locale: defaultLocale, messages, namespace: "optOut" });
  return optOutLineWith(t("defaultEmailLine"));
}

/** The wording a workspace's emails carry: its own, or the translated default. */
export function workspaceOptOutWording(stored: string | null): string {
  return resolveOptOutLine(stored, defaultOptOutLine());
}

/** The line messages end with, or null when the artist turned it off. */
export function workspaceOptOutLine(stored: string | null, enabled: boolean): string | null {
  return enabled ? workspaceOptOutWording(stored) : null;
}
