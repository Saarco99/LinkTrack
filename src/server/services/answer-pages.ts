import "server-only";
import { marksAreOn } from "./marked-downloads";

/** Public pages that each answer one question artists ask a search engine. */
export const ANSWER_PAGES = {
  send: "/send-tracks-to-djs",
  listened: "/see-who-listened",
  leaked: "/find-who-leaked-a-track",
} as const;

export type AnswerPageKey = keyof typeof ANSWER_PAGES;

/** The ones this server may show: without the marking programs it cannot trace a leak. */
export async function shownAnswerPages(): Promise<AnswerPageKey[]> {
  const marks = await marksAreOn();
  return (Object.keys(ANSWER_PAGES) as AnswerPageKey[]).filter((key) => marks || key !== "leaked");
}
