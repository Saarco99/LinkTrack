import { z } from "zod";
import {
  contactChannels,
  contactLimits,
  contactRoles,
  contactTiers,
  type ContactChannel,
  type ContactRole,
  type ContactTier,
} from "./contact-options";
import {
  normalizeCountry,
  normalizeEmail,
  normalizeInstagramHandle,
  normalizeLabels,
  normalizeMultilineText,
  normalizeSingleLineText,
  normalizeSoundCloudUrl,
  normalizeTimezone,
  normalizeTrackstackInboxUrl,
  splitLabelList,
  type Normalized,
} from "./normalize";
import { normalizeWhatsAppNumber } from "./whatsapp-number";

export const contactFields = [
  "name",
  "alias",
  "role",
  "email",
  "soundcloudUrl",
  "trackstackInboxUrl",
  "instagramHandle",
  "whatsappNumber",
  "country",
  "timezone",
  "genres",
  "tags",
  "tier",
  "preferredChannel",
  "labelDemoPolicy",
  "notes",
  "doNotContact",
] as const;
export type ContactField = (typeof contactFields)[number];

/**
 * What the contact form sends: the fields, the country picked for the number,
 * and whether the number was written with its code, which the form took off.
 */
export const contactFormFields = [
  ...contactFields,
  "whatsappCountry",
  "whatsappCodeTaken",
] as const;

/** Codes, not copy: the UI translates them with next-intl. */
export const contactErrorCodes = [
  "invalid",
  "required",
  "too_long",
  "too_many",
  "invalid_option",
  "invalid_email",
  "invalid_url",
  "invalid_host",
  "short_link",
  "not_a_profile",
  "not_an_inbox",
  "invalid_username",
  "invalid_handle",
  "invalid_phone",
  "phone_needs_country",
  "phone_other_country",
  "invalid_country",
  "invalid_timezone",
  "no_channel",
  "channel_address_missing",
] as const;
export type ContactErrorCode = (typeof contactErrorCodes)[number];

/** `form` marks a rule about the contact as a whole, such as "no channel". */
export type ContactFieldError = { field: ContactField | "form"; code: ContactErrorCode };

/** Columns of `contact` that the artist edits, ready to insert or update. */
export type ContactInput = {
  name: string;
  alias: string | null;
  role: ContactRole;
  email: string | null;
  emailNormalized: string | null;
  soundcloudUrl: string | null;
  soundcloudUrlNormalized: string | null;
  trackstackInboxUrl: string | null;
  instagramHandle: string | null;
  /** E.164. */
  whatsappNumber: string | null;
  country: string | null;
  timezone: string | null;
  genres: string[];
  tags: string[];
  tier: ContactTier | null;
  preferredChannel: ContactChannel | null;
  labelDemoPolicy: string | null;
  notes: string | null;
  doNotContact: boolean;
};

const channelField = {
  email: "email",
  soundcloud: "soundcloudUrl",
  trackstack: "trackstackInboxUrl",
  instagram: "instagramHandle",
  whatsapp: "whatsappNumber",
} as const satisfies Record<ContactChannel, ContactField>;

function addCode(
  ctx: Pick<z.core.$RefinementCtx, "addIssue">,
  code: ContactErrorCode,
  path?: PropertyKey[],
): void {
  ctx.addIssue({ code: "custom", message: code, ...(path ? { path } : {}) });
}

// Forms send "" for an empty input and CSV cells are always strings, so a
// blank value means "not set" for every optional field.
const text = z.string({ error: "invalid" }).nullish();

function requiredLine(maxLength: number) {
  return text.transform((value, ctx) => {
    const cleaned = normalizeSingleLineText(value ?? "");
    if (cleaned === "") addCode(ctx, "required");
    else if (cleaned.length > maxLength) addCode(ctx, "too_long");
    return cleaned;
  });
}

function optionalText(maxLength: number, clean: (value: string) => string) {
  return text.transform((value, ctx) => {
    const cleaned = clean(value ?? "");
    if (cleaned.length > maxLength) addCode(ctx, "too_long");
    return cleaned === "" ? null : cleaned;
  });
}

function normalized<T, E extends ContactErrorCode>(normalize: (value: string) => Normalized<T, E>) {
  return text.transform((value, ctx): T | null => {
    if (value == null || value.trim() === "") return null;
    const result = normalize(value);
    if (result.ok) return result.value;
    addCode(ctx, result.error);
    return null;
  });
}

// Spreadsheets write "DJ", "Label" or "E-mail", so options are compared
// without case, spaces, hyphens or underscores.
function optionKey(value: string): string {
  return value.toLowerCase().replace(/[\s_-]/g, "");
}

function option<T extends string>(options: readonly T[]) {
  return text.transform((value, ctx): T | null => {
    const key = optionKey(value ?? "");
    if (key === "") return null;
    const match = options.find((candidate) => optionKey(candidate) === key);
    if (match === undefined) addCode(ctx, "invalid_option");
    return match ?? null;
  });
}

function labels(limits: { maxItems: number; maxLength: number }) {
  return z
    .union([z.string(), z.array(z.string())], { error: "invalid" })
    .nullish()
    .transform((value, ctx) => {
      // Array items are split too, so a stored tag never contains a separator
      // and survives a CSV export and re-import unchanged.
      const items = typeof value === "string" ? [value] : (value ?? []);
      const result = normalizeLabels(items.flatMap(splitLabelList), limits);
      if (result.ok) return result.value;
      addCode(ctx, result.error);
      return [];
    });
}

// HTML checkboxes send "on"; spreadsheets write yes/no, true/false, 1/0 or x.
const TRUE_VALUES: ReadonlySet<string> = new Set(["true", "yes", "y", "1", "x", "on"]);
const FALSE_VALUES: ReadonlySet<string> = new Set(["", "false", "no", "n", "0", "off"]);

const flag = z
  .union([z.boolean(), z.string()], { error: "invalid" })
  .nullish()
  .transform((value, ctx) => {
    if (typeof value === "boolean") return value;
    const key = (value ?? "").trim().toLowerCase();
    if (TRUE_VALUES.has(key)) return true;
    if (!FALSE_VALUES.has(key)) addCode(ctx, "invalid_option");
    return false;
  });

const contactFieldsSchema = z.object({
  name: requiredLine(contactLimits.name),
  alias: optionalText(contactLimits.alias, normalizeSingleLineText),
  role: option(contactRoles),
  email: normalized(normalizeEmail),
  soundcloudUrl: normalized(normalizeSoundCloudUrl),
  trackstackInboxUrl: normalized(normalizeTrackstackInboxUrl),
  instagramHandle: normalized(normalizeInstagramHandle),
  // As typed: reading it can need the country, so the whole contact is checked below.
  whatsappNumber: optionalText(contactLimits.whatsappNumber, normalizeSingleLineText),
  // Only the form sends it, from a list. Anything else counts as not picked.
  whatsappCountry: text.transform((value) => {
    const picked = normalizeCountry(value ?? "");
    return picked.ok ? picked.value : null;
  }),
  whatsappCodeTaken: text.transform((value) => value === "on"),
  country: normalized(normalizeCountry),
  timezone: normalized(normalizeTimezone),
  genres: labels(contactLimits.genres),
  tags: labels(contactLimits.tags),
  tier: option(contactTiers),
  preferredChannel: option(contactChannels),
  labelDemoPolicy: optionalText(contactLimits.labelDemoPolicy, normalizeMultilineText),
  notes: optionalText(contactLimits.notes, normalizeMultilineText),
  doNotContact: flag,
});

/**
 * Validates a contact from a form, an API call or a CSV row, and produces the
 * normalized de-duplication keys. Unknown keys (ids, workspace, timestamps) are
 * dropped. An update sends the whole contact, so the same rules hold for it.
 */
export const contactInputSchema = contactFieldsSchema
  .superRefine(
    (fields, ctx) => {
      // A field that already failed counts as filled in: an artist who typed a
      // broken email gets that one precise error, not a second "no channel".
      const failed = new Set(ctx.issues.map((issue) => issue.path?.[0]));
      const filled = (field: (typeof channelField)[ContactChannel]) =>
        failed.has(field) || fields[field] !== null;

      if (fields.whatsappNumber && !failed.has("whatsappNumber")) {
        const number = readNumber(fields.whatsappNumber, fields);
        if (!number.ok) addCode(ctx, number.error, ["whatsappNumber"]);
      }
      if (!Object.values(channelField).some(filled)) addCode(ctx, "no_channel", []);
      const preferred = fields.preferredChannel;
      if (preferred !== null && !failed.has("preferredChannel")) {
        if (!filled(channelField[preferred])) {
          addCode(ctx, "channel_address_missing", ["preferredChannel"]);
        }
      }
    },
    // Run even when a field failed, so one pass reports every problem in a
    // row, but not when the input is not an object at all.
    { when: (payload) => typeof payload.value === "object" && payload.value !== null },
  )
  .transform((fields): ContactInput => ({
    name: fields.name,
    alias: fields.alias,
    role: fields.role ?? "other",
    email: fields.email?.address ?? null,
    emailNormalized: fields.email?.normalized ?? null,
    // The canonical URL is also the best link to open, so both columns hold it.
    soundcloudUrl: fields.soundcloudUrl,
    soundcloudUrlNormalized: fields.soundcloudUrl,
    trackstackInboxUrl: fields.trackstackInboxUrl,
    instagramHandle: fields.instagramHandle,
    whatsappNumber: checkedNumber(fields),
    country: fields.country,
    timezone: fields.timezone,
    genres: fields.genres,
    tags: fields.tags,
    tier: fields.tier,
    preferredChannel: fields.preferredChannel,
    labelDemoPolicy: fields.labelDemoPolicy,
    notes: fields.notes,
    doNotContact: fields.doNotContact,
  }));

type NumberCountries = {
  whatsappCountry?: string | null;
  whatsappCodeTaken?: boolean;
  country?: string | null;
};

/** The country picked next to the number says more than the one they live in. */
function readNumber(
  number: string,
  { whatsappCountry, whatsappCodeTaken, country }: NumberCountries,
) {
  return whatsappCountry
    ? normalizeWhatsAppNumber(number, whatsappCountry, {
        picked: true,
        codeTaken: whatsappCodeTaken,
      })
    : normalizeWhatsAppNumber(number, country ?? null);
}

/** The refinement above already refused a number that cannot be read. */
function checkedNumber(fields: NumberCountries & { whatsappNumber: string | null }): string | null {
  if (fields.whatsappNumber === null) return null;
  const number = readNumber(fields.whatsappNumber, fields);
  return number.ok ? number.value : null;
}

export type ContactInputResult =
  { ok: true; contact: ContactInput } | { ok: false; errors: ContactFieldError[] };

function isContactField(key: PropertyKey | undefined): key is ContactField {
  return (contactFields as readonly PropertyKey[]).includes(key ?? "");
}

function isContactErrorCode(message: string): message is ContactErrorCode {
  return (contactErrorCodes as readonly string[]).includes(message);
}

function toFieldError(issue: z.core.$ZodIssue): ContactFieldError {
  const [key] = issue.path;
  return {
    field: isContactField(key) ? key : "form",
    code: isContactErrorCode(issue.message) ? issue.message : "invalid",
  };
}

/** Errors carry a field and a code only, never the submitted value. */
export function parseContactInput(input: unknown): ContactInputResult {
  const result = contactInputSchema.safeParse(input);
  if (result.success) return { ok: true, contact: result.data };
  return { ok: false, errors: result.error.issues.map(toFieldError) };
}
