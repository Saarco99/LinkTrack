import type { ErrorTexts } from "@/components/error-view";

/**
 * The texts of `global-error.tsx`, which stands in for the root layout and so
 * has no next-intl around it. Every page loads that file, so it cannot bring
 * the whole catalog. A test keeps these the same as `errorPage` in en.json.
 */
export const GLOBAL_ERROR_TEXTS: ErrorTexts = {
  title: "Something went wrong",
  body: "This page did not load. Check your connection, then try again.",
  again: "Try again",
  noAnswer: "LinkTrack still does not answer. Wait a moment, then try again.",
};
