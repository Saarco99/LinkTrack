import type { FormValues } from "@/lib/form";
import type { StartSettings } from "@/server/domain/campaign-start";

/** The folded settings, as a form sends them: text, and "on" for a ticked box. */
export const SETTINGS_FIELDS = [
  "channelAccountId",
  "linkExpiryDays",
  "allowDownload",
  "feedbackBeforeDownload",
  "playLimit",
] as const;
export type SettingsValues = Record<(typeof SETTINGS_FIELDS)[number], string>;

const tick = (on: boolean) => (on ? "on" : "");

export function settingsValues(settings: StartSettings): SettingsValues {
  return {
    channelAccountId: settings.channelAccountId ?? "",
    linkExpiryDays: String(settings.linkExpiryDays),
    allowDownload: tick(settings.allowDownload),
    feedbackBeforeDownload: tick(settings.feedbackBeforeDownload),
    playLimit: settings.playLimit === null ? "" : String(settings.playLimit),
  };
}

/** What a refused form had. A box that is missing was not ticked, whatever the form started with. */
export function refusedSettings(values: FormValues): SettingsValues {
  return Object.fromEntries(
    SETTINGS_FIELDS.map((name) => [name, values[name] ?? ""]),
  ) as SettingsValues;
}
