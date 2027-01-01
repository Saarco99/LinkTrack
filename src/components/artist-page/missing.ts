import { html } from "./html";
import { plainDocument, type PlainPage } from "./plain";

/**
 * The one answer for an address nobody has, a page that is off or was taken
 * down, and one that may not be there.
 */
export function missingPageDocument(
  page: PlainPage,
  texts: { title: string; body: string; home: string },
): string {
  return plainDocument(
    page,
    html`<h1>${texts.title}</h1>
      <p>${texts.body}</p>
      <a class="go" href="/">${texts.home}</a>`,
  );
}
