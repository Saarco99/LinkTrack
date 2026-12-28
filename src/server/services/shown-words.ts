import "server-only";
import { normalPage, wordsOfVersion, type ShownPage } from "@/server/domain/page-versions";
import { shownWordsOf, type PageWords } from "@/server/domain/page-words";
import { getListeningWords } from "@/server/repositories/listening-words";
import { versionForLink } from "./page-versions";
import { hasBenefit } from "./plans";

/**
 * The words of the normal page recipients see now: the artist's while the plan includes them,
 * checked on every page like the look, so a plan that ends brings the
 * page's own words back at once and the saved ones return with the plan.
 */
export async function shownWords(
  workspaceId: string,
  now?: Date,
  plansOn?: boolean,
): Promise<PageWords> {
  const [saved, included] = await Promise.all([
    getListeningWords(workspaceId),
    hasBenefit(workspaceId, "pageWords", now, plansOn),
  ]);
  return shownWordsOf(saved, included);
}

/** What one link's page shows and asks: the version its person gets, else the normal page. */
export async function pageForLink(
  { workspaceId, id }: { workspaceId: string; id: string },
  now?: Date,
  plansOn?: boolean,
): Promise<ShownPage> {
  const [normal, version] = await Promise.all([
    shownWords(workspaceId, now, plansOn),
    versionForLink(workspaceId, id, now, plansOn),
  ]);
  if (version === null) return normalPage(normal);
  const { words, asksWillPlay, questions } = version;
  return { words: wordsOfVersion(normal, words), asksWillPlay, questions };
}
