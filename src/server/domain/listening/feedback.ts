export const WILL_PLAY_ANSWERS = ["yes", "maybe", "no"] as const;
export type WillPlay = (typeof WILL_PLAY_ANSWERS)[number];

export const FEEDBACK_COMMENT_MAX = 2000;
export const SHORT_TEXT_MAX = 100;
/** A written answer to one of the artist's own questions. */
export const SHORT_ANSWER_MAX = 300;

export const FEEDBACK_FIELDS = [
  "rating",
  "willPlay",
  "preferredVersion",
  "favoriteTrack",
  "comment",
  "publicCredit",
  "creditName",
] as const;

/** Issue with an empty path: the whole form, not one field. */
export const EMPTY_FEEDBACK = "emptyFeedback";

/** What is saved of a comment: the words, and the question they answered if it is known. */
export interface SavedComment {
  comment: string | null;
  commentQuestion: string | null;
}

/**
 * The question to put above the comment box. A saved comment keeps the
 * question it answered for as long as it is there, whatever the page asks by
 * now, so an old answer never stands under a question the person did not see.
 */
export const askedQuestion = (saved: SavedComment | null, current: string): string =>
  (saved?.comment ? saved.commentQuestion : null) ?? current;

/**
 * The question to save with a comment: the one the server asks. What the
 * browser says it showed is only compared with it and never saved. False: the
 * words changed after the page was opened, so this answers another question.
 */
export function answeredQuestion(
  comment: string | null,
  saved: SavedComment | null,
  question: { current: string; shown: string | null },
): string | null | false {
  // Without the question the page showed, nobody knows which one was answered.
  if (comment === null || question.shown === null) return null;
  if (question.shown !== askedQuestion(saved, question.current)) return false;
  // From before questions were saved, and sent again as it was: still unknown.
  if (saved?.comment === comment && saved.commentQuestion === null) return null;
  return question.shown;
}

/** The question to show above a comment: only one that says more than the usual text. */
export const questionToShow = (question: string | null, usual: string): string | null =>
  question === usual ? null : question;
