import { z } from "zod";
import { mayBePrivate } from "./private-links";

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

/** A name or a password in front of the host. */
function hasLogin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { username, password } = new URL(value);
  return username !== "" || password !== "";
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
      // The link is shown on shared reports.
      .refine((url) => !hasLogin(url) && !mayBePrivate(url), { error: "privateLink" })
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
