/*
 * The choices and limits of a contact, for forms. Kept apart from
 * contact-input.ts, whose validation brings along the phone numbering plans,
 * so that client components do not ship them.
 */

// Mirrors the Postgres enums; contact-input.test.ts fails to compile if they drift.
export const contactRoles = ["dj", "producer", "label", "press", "other"] as const;
export type ContactRole = (typeof contactRoles)[number];
export const contactTiers = ["A", "B", "C"] as const;
export type ContactTier = (typeof contactTiers)[number];
export const contactChannels = [
  "email",
  "soundcloud",
  "trackstack",
  "instagram",
  "whatsapp",
] as const;
export type ContactChannel = (typeof contactChannels)[number];

export const contactLimits = {
  name: 200,
  alias: 200,
  whatsappNumber: 100,
  labelDemoPolicy: 2_000,
  notes: 5_000,
  genres: { maxItems: 20, maxLength: 50 },
  tags: { maxItems: 50, maxLength: 50 },
} as const;
