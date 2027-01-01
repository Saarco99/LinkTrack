import { CARD_SIZE } from "@/server/domain/artist-page/card";
import {
  directionOf,
  pagePath,
  visitPath,
  type ArtistPageView,
} from "@/server/domain/artist-page/view";
import type { PartKind } from "@/server/domain/artist-page/parts";
import { html, raw, type Html } from "./html";
import { SHARE } from "./icons";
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
    /** The picture that a chat shows with the address, on this server. */
    card: string;
  };
  booking?: PageContext["booking"];
}

/** In a corner at the top, on any photo. */
const SHARE_CSS = `
.sh:not([hidden]){position:absolute;inset:12px 12px auto;z-index:1;display:flex;flex-direction:row-reverse;align-items:center;gap:10px;color:#fff;font:600 15px/1.25 "Instrument Sans",system-ui,sans-serif;pointer-events:none}
.sh>*{pointer-events:auto}
.sh button{display:flex;align-items:center;gap:7px;min-height:44px;padding:0 15px 0 11px;border:0;border-radius:22px;background:#000000b0;color:inherit;font:inherit;cursor:pointer}
[dir=rtl] .sh button{padding:0 11px 0 15px}
.sh button:hover{background:#2b2830}
.sh button:focus-visible{outline:3px solid #fff;outline-offset:3px}
.sh svg{width:20px;height:20px;fill:currentColor}
.sh span:not(:empty){padding:8px 12px;border-radius:10px;background:#000000d9;overflow-wrap:anywhere}`;

/** The button is hidden until this runs, because it needs a script. */
const SHARE_SCRIPT = `
const share = document.querySelector(".sh");
const [button, said] = share.children;
const { address: url, title, copied } = share.dataset;
button.addEventListener("click", async () => {
  said.textContent = "";
  try {
    if (navigator.share) return await navigator.share({ title, url });
    await navigator.clipboard.writeText(url);
    said.textContent = copied;
  } catch (error) {
    if (error.name !== "AbortError") said.textContent = url;
  }
});
share.hidden = false;`;

/**
 * Says once that somebody looked at the page for a second. Programs that only
 * read it, such as the preview in a chat, run no script or never show it.
 */
const VISIT_SCRIPT = `
let second;
const look = () => {
  clearTimeout(second);
  if (document.visibilityState === "visible") second = setTimeout(seen, 1000);
};
const seen = () => {
  document.removeEventListener("visibilitychange", look);
  fetch(share.dataset.visit, { method: "POST", keepalive: true }).catch(() => {});
};
document.addEventListener("visibilitychange", look);
look();`;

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

/**
 * Plays the shorts, one at a time. Nothing loads before somebody presses. What
 * was really heard is added up, so a jump or a pause is no play.
 */
const SOUND_SCRIPT = `
const sound = new Audio();
const players = document.querySelectorAll(".sounds button");
const counted = new Set();
let playing = null;
let heard = 0;
let last = 0;
const show = () => {
  for (const one of players) {
    const isOn = one === playing && !sound.paused;
    one.classList.toggle("on", isOn);
    one.setAttribute("aria-label", isOn ? one.dataset.pause : one.dataset.play);
    if (one !== playing) one.style.setProperty("--done", 0);
  }
};
const say = (button, failed) => {
  const line = button.parentElement.querySelector("[role=status]");
  line.textContent = failed ? line.dataset.failed : "";
};
const failed = () => {
  if (!playing) return;
  say(playing, true);
  playing = null;
  sound.pause();
  show();
};
for (const one of players) {
  one.addEventListener("click", () => {
    say(one, false);
    if (one !== playing) {
      playing = one;
      heard = last = 0;
      sound.src = one.dataset.sound;
    } else if (!sound.paused) return sound.pause();
    sound.play().catch((error) => error.name !== "AbortError" && one === playing && failed());
  });
}
for (const event of ["play", "pause", "ended"]) sound.addEventListener(event, show);
sound.addEventListener("error", failed);
sound.addEventListener("timeupdate", () => {
  const now = sound.currentTime;
  if (now > last && now - last < 1.5) heard += now - last;
  last = now;
  if (!playing) return;
  playing.style.setProperty("--done", sound.duration ? now / sound.duration : 0);
  const { heard: address } = playing.dataset;
  if (heard <= 5 || counted.has(address)) return;
  counted.add(address);
  fetch(address, { method: "POST", keepalive: true }).catch(() => {});
});`;

/** Without a script there is nothing to hear. */
const NO_SOUND_CSS = ".hear{display:none}";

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
  const has = (kind: PartKind) => view.parts.some((part) => part.kind === kind);
  const styles = raw((pageStyles(view) + SHARE_CSS).replace(INDENT, ""));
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
        <meta property="og:image" content="${visit.origin}${visit.card}" />
        <meta property="og:image:type" content="image/jpeg" />
        <meta property="og:image:width" content="${CARD_SIZE.width}" />
        <meta property="og:image:height" content="${CARD_SIZE.height}" />
        <meta property="og:image:alt" content="${view.name}" />
        <meta name="twitter:card" content="summary_large_image" />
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
        ${
          has("listen")
            ? html`<noscript
                ><style nonce="${visit.nonce}">
                  ${raw(NO_SOUND_CSS)}
                </style></noscript
              >`
            : null
        }
      </head>
      <body>
        <div
          class="sh"
          hidden
          data-address="${address}"
          data-title="${view.name}"
          data-visit="${visitPath(view.address)}"
          data-copied="${texts.copied}"
        >
          <button type="button">${SHARE}${texts.share}</button><span role="status"></span>
        </div>
        ${pageBody({ view, texts, now, booking })}
        <script nonce="${visit.nonce}">
          ${raw(
            SHARE_SCRIPT +
              VISIT_SCRIPT +
              (has("booking") ? BOOKING_SCRIPT : "") +
              (has("listen") ? SOUND_SCRIPT : ""),
          )};
        </script>
      </body>
    </html>`.toString();
}
