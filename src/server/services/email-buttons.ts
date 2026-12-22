import "server-only";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import type { EmailButton } from "@/server/domain/email-buttons";
import { getEmailButtons, setEmailButtons } from "@/server/repositories/email-buttons";
import { hasBenefit } from "./plans";

export type SaveEmailButtonsResult = { ok: true } | { ok: false; error: "plan_needed" };

/** Buttons come with Pro. Turning them off is open to every plan: it only takes away. */
export async function saveEmailButtons(
  workspaceId: string,
  on: boolean,
  options: { now?: Date; plansOn?: boolean } = {},
): Promise<SaveEmailButtonsResult> {
  if (on && !(await hasBenefit(workspaceId, "emailButtons", options.now, options.plansOn))) {
    return { ok: false, error: "plan_needed" };
  }
  await setEmailButtons(workspaceId, on);
  return { ok: true };
}

/** Whether emails go out with buttons now: the artist asked for them and the plan has them. */
export async function emailButtonsGoOut(
  workspaceId: string,
  options: { now?: Date; plansOn?: boolean } = {},
): Promise<boolean> {
  if (!(await getEmailButtons(workspaceId))) return false;
  return hasBenefit(workspaceId, "emailButtons", options.now, options.plansOn);
}

// Emails are written in the default language, so the buttons are too.
const buttonWords = createTranslator({
  locale: defaultLocale,
  messages,
  namespace: "emailButtons",
});

/**
 * The links an email shows as buttons, with their words. Sending and the
 * review step both use it, so Review shows the buttons that go out.
 */
export function emailButtonsFor(listenUrl: string, catalogUrl: string | null): EmailButton[] {
  const buttons: EmailButton[] = [{ url: listenUrl, label: buttonWords("listen") }];
  if (catalogUrl !== null) buttons.push({ url: catalogUrl, label: buttonWords("catalog") });
  return buttons;
}
