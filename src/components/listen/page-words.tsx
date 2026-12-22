"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { PageWordKey, PageWords } from "@/server/domain/page-words";

const PageWordsContext = createContext<PageWords>({});

/**
 * The artist's own words for the page's texts (Pro and Max). The server
 * passes them only while the plan includes them and the link is open, so
 * everything under an empty provider keeps the page's own words.
 */
export function PageWordsProvider({ words, children }: { words: PageWords; children: ReactNode }) {
  return <PageWordsContext value={words}>{children}</PageWordsContext>;
}

/** The artist's word for one text, or the page's own when they kept it. */
export function usePageWord(): (key: PageWordKey, own: string) => string {
  const words = useContext(PageWordsContext);
  return (key, own) => words[key] ?? own;
}
