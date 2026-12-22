import { z } from "zod";
import { campaignLimits } from "./campaigns";
import { parseTemplate, type TemplatePart } from "./merge-fields";
import {
  normalizeLineBreaks,
  textOverLimit,
  type MessageValues,
  type StartTexts,
} from "./message-compose";

/*
 * A message template is a subject and a message the artist saved under a
 * name, to start a later campaign's message from. Merge fields are kept as
 * written; nothing is filled in until the template is used in a campaign.
 */

export const templateLimits = {
  name: 80,
  /** A short list to pick from, not a library. */
  perWorkspace: 50,
} as const;

export const messageTemplateNameSchema = z
  .string({ error: "required" })
  .trim()
  .min(1, { error: "required" })
  .max(templateLimits.name, { error: "tooLong" });

/**
 * Text as the composer accepts it: no template problem, and no longer than a
 * campaign message, counted the way the composer counts it. The track is not
 * known yet, so a SoundCloud link field is allowed here.
 */
const templateText = (part: TemplatePart) =>
  z
    .string({ error: "required" })
    .transform(normalizeLineBreaks)
    .refine((text) => text.trim() !== "", { error: "required", abort: true })
    .refine((text) => textOverLimit(text, campaignLimits[part]) === 0, {
      error: "tooLong",
      abort: true,
    })
    .refine((text) => parseTemplate(text, part).issues.length === 0, {
      error: "invalidTemplate",
    })
    .transform((text) => text.trim());

export const messageTemplateSchema = z.object({
  name: messageTemplateNameSchema,
  subject: templateText("subject"),
  body: templateText("body"),
});
export type MessageTemplateInput = z.infer<typeof messageTemplateSchema>;

function sameText(a: MessageValues, b: MessageValues): boolean {
  return (
    normalizeLineBreaks(a.subject) === normalizeLineBreaks(b.subject) &&
    normalizeLineBreaks(a.body) === normalizeLineBreaks(b.body)
  );
}

/**
 * Whether using a template would replace words the artist wrote. Empty text,
 * or text that is still a ready-made start or a saved template word for word,
 * is replaced without asking.
 */
export function replaceNeedsConfirm(
  current: MessageValues,
  starts: StartTexts,
  templates: readonly MessageValues[],
): boolean {
  if (current.subject.trim() === "" && current.body.trim() === "") return false;
  const unchanged = [...Object.values(starts), ...templates];
  return !unchanged.some((text) => sameText(current, text));
}

/**
 * The text a campaign's message step opens with: what the campaign saved,
 * else the template the artist made the default, else the friendly start.
 */
export function openingText(
  saved: MessageValues | null,
  defaultTemplate: MessageValues | null,
  starts: StartTexts,
): MessageValues {
  if (saved) return saved;
  if (defaultTemplate) {
    return {
      subject: normalizeLineBreaks(defaultTemplate.subject),
      body: normalizeLineBreaks(defaultTemplate.body),
    };
  }
  return starts.friend;
}
