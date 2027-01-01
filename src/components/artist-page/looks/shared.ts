import { inkOn } from "@/server/domain/artist-page/looks";
import type { Show, ShownPart, ShownPartOf } from "@/server/domain/artist-page/parts";
import { heardPath, pagePath, type ArtistPageView } from "@/server/domain/artist-page/view";
import { cssUrl, html, type Child, type Html } from "../html";
import { PAUSE, PLAY, PROFILE_ICONS } from "../icons";
import type { PageFont } from "../fonts";
import { showDay, yearIfOther, type PageTexts } from "../texts";

/** What is known while one page is written. */
export interface PageContext {
  view: ArtistPageView;
  texts: PageTexts;
  now: Date;
  /** The address for bookings, for the one who pressed the button without JavaScript. */
  booking: { partId: string; email: string } | null;
}

/** One look: its colours, its typefaces, its style sheet and how it writes the page. */
export interface LookDesign {
  /** Values of the variables in the style sheets. */
  colors: { ground: string; text: string; button: string };
  fonts: readonly PageFont[];
  css: string;
  /** What the style sheet needs to know of this page. */
  variables?: (view: ArtistPageView) => string;
  head: (context: PageContext) => Html;
  part: (part: ShownPart, context: PageContext) => Html;
  footer: (context: PageContext) => Html;
}

/** What an artist's link tells the other side and search engines: nothing, and no advice of ours. */
export const REL = "noreferrer nofollow ugc";

export const mailto = (email: string): string => `mailto:${encodeURI(email)}`;

/** Where the button for bookings asks for the address. */
export const bookingPath = (address: string, partId: string): string =>
  `${pagePath(address)}/booking/${partId}`;

/**
 * What the artist typed, in the direction of its own first letter. The place
 * of it stays that of the page: a Latin title on a Hebrew page starts on the right.
 */
export const own = (text: Child): Html => html`<bdi>${text}</bdi>`;

export const small = (text: string | null): Child =>
  text ? html`<small>${own(text)}</small>` : null;

/** Pictures further down wait until somebody scrolls there. */
export const cover = (src: string, alt = ""): Html =>
  html`<img src="${src}" alt="${alt}" loading="lazy" decoding="async" />`;

export const profileIcons = ({ view, texts }: PageContext): Child =>
  view.profiles.length > 0
    ? html`<nav class="soc" aria-label="${texts.profiles}">
        ${view.profiles.map(
          ({ name, url }) =>
            html`<a href="${url}" rel="${REL} me" aria-label="${texts.profile[name]}"
              >${PROFILE_ICONS[name]}</a
            >`,
        )}
      </nav>`
    : null;

export const shopButtons = (part: ShownPartOf<"release">, { texts }: PageContext): Child =>
  part.stores.length > 0
    ? html`<div class="stores">
        ${part.stores.map(
          ({ name, url }) => html`<a href="${url}" rel="${REL}">${name || texts.listen}</a>`,
        )}
      </div>`
    : null;

function showRow(show: Show, { texts, now }: PageContext): Html {
  const day = (options: Intl.DateTimeFormatOptions) => showDay(show.date, texts.locale, options);
  const month = day({ month: "short", ...yearIfOther(show.date, now) });
  const inside = html`<time datetime="${show.date}"
      >${day({ day: "numeric" })}<small>${month}</small></time
    ><span
      ><b>${own(show.place)}</b
      ><em
        >${own(html`${show.city ? html`${own(show.city)}, ` : null}${day({ weekday: "long" })}`)}</em
      ></span
    >`;
  return show.url
    ? html`<a href="${show.url}" rel="${REL}">${inside}<u>${texts.tickets}</u></a>`
    : html`<div>${inside}</div>`;
}

export const showList = (part: ShownPartOf<"shows">, context: PageContext): Html =>
  html`<div class="shows">${part.shows.map((show) => showRow(show, context))}</div>`;

const minutes = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** The shorts of the part that plays them, one button each. It needs a script (`SOUND_SCRIPT`). */
export const soundList = ({ tracks }: ShownPartOf<"listen">, { view, texts }: PageContext): Html =>
  html`<div class="sounds">
    ${tracks.map(
      ({ id, title, sound, seconds }) =>
        html`<button
          type="button"
          aria-label="${texts.play(title)}"
          data-play="${texts.play(title)}"
          data-pause="${texts.pause(title)}"
          data-sound="${sound}"
          data-heard="${heardPath(view.address, id)}"
        >
          <i>${PLAY}${PAUSE}</i><b>${own(title)}</b><u>${minutes(seconds)}</u>
        </button>`,
    )}
    <p role="status" data-failed="${texts.noSound}"></p>
  </div>`;

/** That visits are counted, and plays where there is something to play. */
export const countedNote = ({ view, texts }: PageContext): string =>
  view.parts.some((part) => part.kind === "listen") ? texts.countedPlays : texts.counted;

/** The picture that glows behind the page: of the first part with one, or the artist's. */
function glowOf(view: ArtistPageView): string {
  const first = view.parts.find((part) => "picture" in part && part.picture !== null);
  const src = first && "picture" in first ? first.picture : view.picture;
  return src ? cssUrl(src) : "radial-gradient(var(--accent),var(--ground) 70%)";
}

/** The variables of one page. Colours are checked when they are saved, and by the database. */
export const pageVariables = (view: ArtistPageView, design: LookDesign): string =>
  `.pg{--ground:${design.colors.ground};--text:${design.colors.text};--btn:${design.colors.button};` +
  `--accent:${view.accent};--on-accent:${inkOn(view.accent)};--art:${glowOf(view)}}` +
  `html{background:${design.colors.ground}}${design.variables?.(view) ?? ""}`;

/** Under every look. Lengths follow the reading direction. */
export const SHARED_CSS = `
*{box-sizing:border-box}
html{color-scheme:dark;-webkit-text-size-adjust:100%}
body{margin:0;min-height:100svh}
.pg{container-type:inline-size;min-height:100svh;background:var(--ground);color:var(--text);font:16px/1.5 "Instrument Sans",system-ui,sans-serif;position:relative;isolation:isolate;overflow:hidden;display:flex;flex-direction:column;-webkit-tap-highlight-color:transparent}
.pg a,.pg button{color:inherit;text-decoration:none}
.pg button{font:inherit;border:0;text-align:inherit;cursor:pointer}
.pg form{margin:0}
.pg :focus-visible{outline:3px solid var(--text);outline-offset:3px}
.pg h1,.pg h2,.pg p{margin:0;overflow-wrap:anywhere}
.pg .head p,.pg .words{white-space:pre-line}
.pg .pic{display:block;object-fit:cover}
.pg .soc{display:flex;flex-wrap:wrap;gap:2px;margin-inline:-11px}
.pg .soc a{width:46px;height:46px;display:grid;place-items:center}
.pg .soc svg{width:23px;height:23px;fill:currentColor;display:block}
.pg .soc a:hover{color:var(--accent)}
.pg .list{display:grid;width:100%;margin-inline:auto}
.pg .list>*{min-width:0}
.pg .list img{background:color-mix(in srgb,currentColor 12%,transparent)}
.pg .go{fill:none;stroke:currentColor;stroke-width:2.2}
[dir=rtl] .go:not(.down){scale:-1 1}
.pg small{display:block;font-weight:400;overflow-wrap:anywhere}
.pg .stores{display:grid;gap:8px}
.pg .stores a{min-height:48px;display:grid;place-items:center;font-weight:600;text-align:center;line-height:1.2;overflow-wrap:anywhere}
.pg .shows>*{display:grid;grid-template-columns:58px minmax(0,1fr) auto;gap:14px;align-items:center;min-height:70px;padding:9px 0;border-bottom:1px solid color-mix(in srgb,currentColor 30%,transparent)}
.pg .shows b{display:block;line-height:1.25;overflow-wrap:anywhere}
.pg .shows em{font-style:normal;font-size:15px;opacity:.8;overflow-wrap:anywhere}
.pg .shows u{text-decoration:none;font-weight:600;font-size:15px;padding:9px 14px}
.pg .sounds{display:grid;gap:8px}
.pg .sounds button{--done:0;position:relative;display:grid;grid-template-columns:44px minmax(0,1fr) auto;align-items:center;gap:12px;width:100%;min-height:60px;padding:8px 14px 8px 8px;overflow:hidden;background:var(--sound);border-radius:var(--round)}
[dir=rtl] .sounds button{padding:8px 8px 8px 14px}
.pg .sounds button::after{content:"";position:absolute;inset:auto 0 0;height:3px;background:var(--accent);transform:scaleX(var(--done));transform-origin:0 0}
[dir=rtl] .sounds button::after{transform-origin:100% 0}
.pg .sounds button:hover{background:color-mix(in srgb,currentColor 14%,var(--sound))}
.pg .sounds i{width:44px;height:44px;display:grid;place-items:center;border-radius:50%;background:var(--accent);color:var(--on-accent)}
.pg .sounds svg{width:20px;height:20px;fill:currentColor}
.pg .sounds button:not(.on) svg+svg,.pg .sounds .on svg:first-child{display:none}
.pg .sounds b{font-weight:600;line-height:1.25;overflow-wrap:anywhere}
.pg .sounds u{text-decoration:none;font-size:14px;opacity:.74;font-variant-numeric:tabular-nums}
.pg .sounds p:empty{display:none}
.pg .made{margin:auto auto 0;display:flex;flex-wrap:wrap;justify-content:center;font-size:14px}
.pg .made p{width:100%;text-align:center;padding:2px 0 6px}
.pg .made a{text-decoration:underline;text-underline-offset:3px;padding-block:10px}
`;
