import { z } from "zod";
import { withHttps } from "./artist-profile";

/*
 * "More from me": a press kit and a few released tracks at the bottom of the
 * artist's listening pages. Part of a paid plan (`moreFromMe` in plans.ts).
 * Plain links that open in a new tab: no player, no preview, nothing the page
 * loads from another site (CLAUDE.md §2 rule 5). The free profile links
 * (artist-profile.ts) stay where they are and are never repeated here.
 */

export const moreFromMeLimits = { released: 3, titleMax: 100, urlMax: 500 } as const;

export interface ReleasedLink {
  title: string;
  url: string;
}

export interface MoreFromMe {
  pressKit: string | null;
  released: ReleasedLink[];
}

export const EMPTY_MORE_FROM_ME: MoreFromMe = { pressKit: null, released: [] };

// Only https: a page that a recipient opens must never lead to script or plain http.
const httpsUrl = z
  .string()
  .max(moreFromMeLimits.urlMax, { error: "tooLong" })
  .transform(withHttps)
  .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain, error: "invalidUrl" }));

const trimmed = z.string().transform((value) => value.trim());

const releasedRow = z.object({ title: trimmed, url: trimmed }).superRefine((row, ctx) => {
  if (row.title === "" && row.url !== "") {
    ctx.addIssue({ code: "custom", path: ["title"], message: "required" });
  }
  if (row.url === "" && row.title !== "") {
    ctx.addIssue({ code: "custom", path: ["url"], message: "required" });
  }
});

export const moreFromMeSchema = z
  .object({
    pressKit: z
      .string()
      .nullable()
      .transform((value) => (value ?? "").trim())
      .pipe(z.union([z.literal("").transform(() => null), httpsUrl])),
    released: z.array(releasedRow).max(moreFromMeLimits.released, { error: "tooMany" }),
  })
  .transform((input, ctx): MoreFromMe => {
    const released: ReleasedLink[] = [];
    input.released.forEach((row, index) => {
      if (row.title === "" && row.url === "") return;
      if (row.title.length > moreFromMeLimits.titleMax) {
        ctx.addIssue({ code: "custom", path: ["released", index, "title"], message: "tooLong" });
        return;
      }
      const url = httpsUrl.safeParse(row.url);
      if (!url.success) {
        const message = url.error.issues[0]?.message ?? "invalidUrl";
        ctx.addIssue({ code: "custom", path: ["released", index, "url"], message });
        return;
      }
      released.push({ title: row.title, url: url.data });
    });
    return { pressKit: input.pressKit, released };
  });

export function isEmptyMoreFromMe({ pressKit, released }: MoreFromMe): boolean {
  return pressKit === null && released.length === 0;
}
