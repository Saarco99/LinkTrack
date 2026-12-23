import { OWN_LOOK_ATTRIBUTE } from "@/server/domain/app-theme";

/**
 * Marks a page recipients see: the app's theme (Settings → Appearance) stays
 * off it, so the artist sees their page as recipients do. First in the page,
 * before anything that could paint.
 */
export function OwnLookPage() {
  return <span hidden {...{ [OWN_LOOK_ATTRIBUTE]: "" }} />;
}
