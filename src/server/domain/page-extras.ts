import { z } from "zod";
import type { BackdropKind, HeadingFont } from "./listening-style";
import {
  EMPTY_MORE_FROM_ME,
  isEmptyMoreFromMe,
  moreFromMeSchema,
  type MoreFromMe,
} from "./more-from-me";
import { ownQuestionsSchema, type OwnQuestion } from "./own-questions";
import type { PlanBenefit } from "./plans";

/** What the artist adds to their listening pages besides their look: questions and links. */
export interface SavedExtras {
  questions: OwnQuestion[];
  moreFromMe: MoreFromMe;
}

export const EMPTY_EXTRAS: SavedExtras = { questions: [], moreFromMe: EMPTY_MORE_FROM_ME };

export const extrasSchema = z.object({
  questions: ownQuestionsSchema,
  moreFromMe: moreFromMeSchema,
});

/** The editor sends the extras as one JSON field next to the look's own fields. */
export const extrasInputSchema = z
  .string()
  .optional()
  .transform((text, ctx): unknown => {
    if (text === undefined) return { questions: [], moreFromMe: { pressKit: "", released: [] } };
    try {
      return JSON.parse(text);
    } catch {
      ctx.addIssue({ code: "custom", message: "invalid", input: text });
      return z.NEVER;
    }
  })
  .pipe(extrasSchema);

/** The extras recipients see: each one only while the plan includes it. */
export function shownExtrasOf(
  saved: SavedExtras,
  included: { ownQuestions: boolean; moreFromMe: boolean },
): SavedExtras {
  return {
    questions: included.ownQuestions ? saved.questions : [],
    moreFromMe: included.moreFromMe ? saved.moreFromMe : EMPTY_MORE_FROM_ME,
  };
}

/** The plan benefits one save of the Look page needs. */
export function benefitsUsedBy(
  style: { font: HeadingFont; backdrop: BackdropKind },
  extras: SavedExtras,
): PlanBenefit[] {
  return [
    "ownLook" as const,
    ...(style.font !== "pixel" || style.backdrop !== "plain" ? (["pageStyle"] as const) : []),
    ...(extras.questions.length > 0 ? (["ownQuestions"] as const) : []),
    ...(isEmptyMoreFromMe(extras.moreFromMe) ? [] : (["moreFromMe"] as const)),
  ];
}
