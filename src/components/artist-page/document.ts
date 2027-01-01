import { directionOf, pagePath, type ArtistPageView } from "@/server/domain/artist-page/view";
import { html, raw, type Html } from "./html";
import { LOOK_DESIGNS } from "./looks";
import { pageVariables, SHARED_CSS, type PageContext } from "./looks/shared";
import type { PageTexts } from "./texts";

/*
 * The whole page as one HTML document (ADR-0010). The preview in the editor
 * uses the same styles and the same body, so the artist sees what visitors get.
 */

interface DocumentOptions {
  texts: PageTexts;
  now: Date;
  /** The direction of the language of our own words. */
  dir: "ltr" | "rtl";
  visit: {
    nonce: string;
    /** linktrack.app, for what other sites and chat apps read of the page. */
    origin: string;
    /** Whether search engines may list it. */
    listed: boolean;
  };
  booking?: PageContext["booking"];
}

/**
 * Puts the address for bookings in the place of its button. Without it, or
 * when something goes wrong, the button opens the same page with the address.
 */
const BOOKING_SCRIPT = `
for (const form of document.querySelectorAll("form")) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const answer = await fetch(form.action, { method: "POST" });
      const page = new DOMParser().parseFromString(await answer.text(), "text/html");
      const link = document.adoptNode(page.getElementById("booking"));
      form.replaceWith(link);
      link.focus();
    } catch {
      form.submit();
    }
  });
}`;

export const pageBody = (context: PageContext): Html => {
  const design = LOOK_DESIGNS[context.view.look];
  const { parts } = context.view;
  return html`<div class="pg">
    <main>
      ${design.head(context)}${
        parts.length > 0
          ? html`<div class="list">${parts.map((part) => design.part(part, context))}</div>`
          : null
      }
    </main>
    ${design.footer(context)}
  </div>`;
};

/** All styles of a page. `cssUrl` and the checks of colours keep what artists typed out of it. */
export const pageStyles = (view: ArtistPageView): string => {
  const design = LOOK_DESIGNS[view.look];
  return (
    design.fonts.map((font) => font.css).join("") +
    SHARED_CSS +
    design.css +
    pageVariables(view, design)
  );
};

/** The way the page runs: as the artist's name is written, or else as our own words. */
export const pageDirection = (view: ArtistPageView, ours: "ltr" | "rtl"): "ltr" | "rtl" =>
  directionOf(view.name) ?? directionOf(view.line ?? "") ?? ours;

const INDENT = /\n\s*/g;

export function artistPageDocument(view: ArtistPageView, options: DocumentOptions): string {
  const { texts, now, visit, booking = null } = options;
  const title = `${view.name} (@${view.address})`;
  const address = visit.origin + pagePath(view.address);
  const styles = raw(pageStyles(view).replace(INDENT, ""));
  return html`<!doctype html>
    <html lang="${texts.locale}" dir="${pageDirection(view, options.dir)}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title}</title>
        ${view.line ? html`<meta name="description" content="${view.line}" />` : null}
        ${visit.listed ? html`<link rel="canonical" href="${address}" />` : html`<meta name="robots" content="noindex" />`}
        <meta property="og:type" content="profile" />
        <meta property="og:title" content="${view.name}" />
        <meta property="og:url" content="${address}" />
        ${view.line ? html`<meta property="og:description" content="${view.line}" />` : null}
        ${view.picture ? html`<meta property="og:image" content="${visit.origin}${view.picture}" />` : null}
        <meta name="theme-color" content="${LOOK_DESIGNS[view.look].colors.ground}" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        ${LOOK_DESIGNS[view.look].fonts.map(
          (font) =>
            html`<link
              rel="preload"
              href="${font.preload}"
              as="font"
              type="font/woff2"
              crossorigin
            />`,
        )}
        <style nonce="${visit.nonce}">
          ${styles}
        </style>
      </head>
      <body>
        ${pageBody({ view, texts, now, booking })}
        ${
          view.parts.some((part) => part.kind === "booking")
            ? html`<script nonce="${visit.nonce}">
                ${raw(BOOKING_SCRIPT)};
              </script>`
            : null
        }
      </body>
    </html>`.toString();
}
