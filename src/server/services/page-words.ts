import "server-only";
import { cache } from "react";
import { normalPage, type ShownPage } from "@/server/domain/page-versions";
import type { PageWords } from "@/server/domain/page-words";
import { openCatalogLinkForRender } from "./catalog";
import { openListenLinkForRender } from "./listening";
import { pageForLink, shownWords } from "./shown-words";

/**
 * What the page behind a recipient's address shows and asks. Malformed, unknown, expired and
 * revoked links all get LinkTrack's own page, so they look the same for
 * every artist (CLAUDE.md §10).
 */
export const pageOfListenToken = cache(async (token: string): Promise<ShownPage> => {
  const link = await openListenLinkForRender(token);
  return link ? pageForLink(link) : normalPage({});
});

/** The normal page's words on a catalog page: its answer buttons share them. It has no versions. */
export const wordsOfCatalogToken = cache(async (token: string): Promise<PageWords> => {
  const link = await openCatalogLinkForRender(token);
  return link ? shownWords(link.workspaceId) : {};
});
