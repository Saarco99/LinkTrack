/**
 * The form fields of the artist's own questions. In a module of its own,
 * because the page draws them in the browser and the action reads them on the
 * server.
 */

/** Between the place of a question on the page and the answer pressed. */
export const ANSWER_SEPARATOR = ":";

/** The text a question with buttons showed. */
export const questionField = (index: number) => `question-${index}`;

/** The two fields of a written question: the text it showed, and the answer. */
export const writtenFields = (index: number) => ({
  question: `own-question-${index}`,
  answer: `own-answer-${index}`,
});
