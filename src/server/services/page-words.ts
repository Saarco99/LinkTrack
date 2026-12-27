import "server-only";
import { cache } from "react";
import { wordsOfVersion, type ShownPageWords } from "@/server/domain/page-versions";
import { shownWordsOf, type PageWords } from "@/server/domain/page-words";
import { getListeningWords } from "@/server/repositories/listening-words";
import { openCatalogLinkForRender } from "./catalog";
import { openListenLinkForRender } from "./listening";
import { versionWordsForLink } from "./page-versions";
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

/** The words on one link's page: those of the version its person gets, else the normal page's. */
export async function wordsForLink(
  { workspaceId, id }: { workspaceId: string; id: string },
  now?: Date,
  plansOn?: boolean,
): Promise<ShownPageWords> {
  const [normal, version] = await Promise.all([
    shownWords(workspaceId, now, plansOn),
    versionWordsForLink(workspaceId, id, now, plansOn),
  ]);
  return version === null ? normal : wordsOfVersion(normal, version);
}

/**
 * The words behind a recipient's address. Malformed, unknown, expired and
 * revoked links all get the page's own words, so they look the same for
 * every artist (CLAUDE.md §10).
 */
export const wordsOfListenToken = cache(async (token: string): Promise<ShownPageWords> => {
  const link = await openListenLinkForRender(token);
  return link ? wordsForLink(link) : {};
});

/** The normal page's words on a catalog page: its answer buttons share them. It has no versions. */
export const wordsOfCatalogToken = cache(async (token: string): Promise<PageWords> => {
  const link = await openCatalogLinkForRender(token);
  return link ? shownWords(link.workspaceId) : {};
});
