import { z } from "zod";

/** Where a track was played. The order is the order of the form's choices. */
export const SUPPORT_KINDS = ["radio", "dj_set", "chart", "playlist", "other"] as const;
export type SupportKind = (typeof SUPPORT_KINDS)[number];

export const SUPPORT_ENTRY_FIELDS = [
  "contactId",
  "supporterName",
  "kind",
  "outlet",
  "playedOn",
  "url",
] as const;

const text = (max: number) => z.string().max(max, { error: "tooLong" });

const LISTENING_PAGE = /\/l\/[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/;

function isHost(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/**
 * Links that open private audio: SoundCloud secret links, Dropbox files and
 * LinkTrack's own listening pages. They must not reach a shared report. A short
 * SoundCloud link can hide a secret one, so it is refused as well.
 */
function mayBePrivate(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password || LISTENING_PAGE.test(url.pathname)) return true;
  const host = url.hostname.toLowerCase();
  if (isHost(host, "dropbox.com") || isHost(host, "dropboxusercontent.com")) return true;
  if (!isHost(host, "soundcloud.com")) return false;
  return (
    host === "on.soundcloud.com" ||
    url.searchParams.has("secret_token") ||
    url.pathname.split("/").some((segment) => /^s-[A-Za-z0-9]+$/.test(segment))
  );
}

/**
 * One "where it was played" entry, as the track page's form sends it. Blank
 * fields arrive as undefined (see readForm). Who played it is either a picked
 * contact or a typed name; a picked contact wins, so a name left in the text
 * box is not stored next to it.
 */
export const supportEntryInputSchema = z
  .object({
    contactId: z.uuid({ error: "invalidChoice" }).optional(),
    supporterName: text(200).optional(),
    kind: z.enum(SUPPORT_KINDS, { error: "invalidChoice" }),
    outlet: text(200).optional(),
    playedOn: z.iso.date({
      error: (issue) => (issue.input === undefined ? "required" : "invalidDate"),
    }),
    url: z
      .string()
      .max(2000, { error: "tooLong" })
      .pipe(z.url({ protocol: /^https?$/, error: "invalidUrl" }))
      .refine((url) => !mayBePrivate(url), { error: "privateLink" })
      .optional(),
  })
  .superRefine((entry, ctx) => {
    if (entry.contactId === undefined && entry.supporterName === undefined) {
      ctx.addIssue({ code: "custom", path: ["supporterName"], message: "whoRequired" });
    }
  })
  .transform(({ supporterName, ...entry }) => ({
    ...entry,
    supporterName: entry.contactId === undefined ? supporterName : undefined,
  }));

export type SupportEntryInput = Omit<z.infer<typeof supportEntryInputSchema>, "supporterName"> & {
  supporterName?: string | undefined;
};
