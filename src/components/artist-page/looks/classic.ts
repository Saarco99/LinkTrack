import { artistInitials } from "@/server/domain/artist-picture";
import { reportPath } from "@/server/domain/artist-page/view";
import type { ShownPart } from "@/server/domain/artist-page/parts";
import { SANS } from "../fonts";
import { html, type Child, type Html } from "../html";
import { ARROW, ARROW_DOWN, CALENDAR, ENVELOPE } from "../icons";
import {
  bookingPath,
  countedNote,
  cover,
  mailto,
  own,
  profileIcons,
  REL,
  shopButtons,
  showList,
  small,
  soundList,
  type LookDesign,
  type PageContext,
} from "./shared";

/* A small round photo, and every link in a row of one height. The look a page starts with. */

const title = (text: string, note: Child = null): Html =>
  html`<span><span>${own(text)}</span>${note}</span>`;

const symbol = (icon: Html): Html => html`<span class="ic">${icon}</span>`;
const nothing = html`<span></span>`;

/** A row that opens in place, without JavaScript. */
const fold = (start: Child, words: Html, inside: Child): Html =>
  html`<details>
    <summary>${start}${words}${ARROW_DOWN}</summary>
    <div class="in">${inside}</div>
  </details>`;

function part(one: ShownPart, context: PageContext): Html {
  const { view, texts, now, booking } = context;
  switch (one.kind) {
    case "link":
      return html`<a class="rw${one.standsOut ? " star" : ""}" href="${one.url}" rel="${REL}"
        >${one.picture ? cover(one.picture) : nothing}${title(one.title, small(one.note))}${ARROW}</a
      >`;
    case "release": {
      const picture = one.picture ? cover(one.picture) : nothing;
      const words = title(one.title, small(one.note));
      const shops = shopButtons(one, context);
      return shops
        ? fold(picture, words, shops)
        : html`<div class="rw">${picture}${words}${nothing}</div>`;
    }
    case "shows": {
      const next = one.shows[0];
      return fold(
        symbol(CALENDAR),
        title(one.title, next ? small(texts.nextShow(next, now)) : null),
        showList(one, context),
      );
    }
    case "text":
      return html`<section class="say">
        ${one.title ? html`<h2>${own(one.title)}</h2>` : null}
        <p class="words">${own(one.text)}</p>
      </section>`;
    case "listen":
      return html`<section class="hear">
        <h2>${own(one.title)}</h2>
        ${soundList(one, context)}
      </section>`;
    case "booking":
      return booking?.partId === one.id
        ? html`<a class="rw" id="booking" href="${mailto(booking.email)}"
            >${symbol(ENVELOPE)}${title(booking.email, small(texts.bookingHint))}${nothing}</a
          >`
        : html`<form method="post" action="${bookingPath(view.address, one.id)}#booking">
            <button class="rw">${symbol(ENVELOPE)}${title(one.title)}${ARROW}</button>
          </form>`;
  }
}

export const classic: LookDesign = {
  colors: { ground: "#0b0a0d", text: "#ffffff", button: "#000000a8" },
  fonts: [SANS],
  head: (context) => {
    const { name, line, picture } = context.view;
    return html`<header class="head">
      ${
        picture
          ? html`<img class="pic" src="${picture}" alt="" width="112" height="112" />`
          : html`<span class="pic none" aria-hidden="true">${artistInitials(name)}</span>`
      }
      <h1>${own(name)}</h1>
      ${line ? html`<p>${own(line)}</p>` : null}${profileIcons(context)}
    </header>`;
  },
  part,
  footer: (context) => {
    const { view, texts } = context;
    return html`<footer class="made">
      <span><a href="/">${texts.made}</a></span
      ><a href="/privacy">${texts.privacy}</a
      ><a href="${reportPath(view.address)}" rel="nofollow">${texts.report}</a>
      <p>${countedNote(context)}</p>
    </footer>`;
  },
  css: `
.pg::before{content:"";position:absolute;inset:-120px -120px auto;height:900px;z-index:-1;background:var(--art) center/cover;filter:blur(90px) saturate(1.15);opacity:.42;-webkit-mask:linear-gradient(#000 30%,transparent);mask:linear-gradient(#000 30%,transparent)}
.head{display:grid;justify-items:center;text-align:center;padding:48px 24px 0}
.pic{width:96px;height:96px;border-radius:50%;object-position:50% 30%}
.pg .pic.none{display:grid;place-items:center;background:var(--accent);color:var(--on-accent);font:700 34px/1 "Instrument Sans",system-ui,sans-serif}
.head h1{font:700 27px/1.15 "Instrument Sans",system-ui,sans-serif;letter-spacing:-.02em;margin-top:14px;max-width:100%}
.head p{font-size:15.5px;line-height:1.45;opacity:.78;margin-top:6px;max-width:34em}
.soc{justify-content:center;margin-top:8px}
.list{gap:12px;padding:16px 16px 24px;max-width:612px}
.rw,summary{display:grid;grid-template-columns:48px minmax(0,1fr) 48px;align-items:center;min-height:66px;padding:8px;text-align:center;cursor:pointer;list-style:none;width:100%;font:600 16px/1.25 "Instrument Sans",system-ui,sans-serif;overflow-wrap:anywhere}
.pg button.rw{font:600 16px/1.25 "Instrument Sans",system-ui,sans-serif;text-align:center}
summary::-webkit-details-marker{display:none}
.rw>span>span,summary>span>span{display:block}
.rw,details{background:var(--btn);border-radius:14px}
div.rw{cursor:auto}
summary{border-radius:14px}
.rw:not(div):hover,summary:hover{background:#ffffff14}
.rw.star,.rw.star:hover{background:var(--accent);color:var(--on-accent)}
.rw.star:hover{filter:brightness(.92)}
.rw img,summary img,.ic{width:48px;height:48px;object-fit:cover;border-radius:9px;display:grid;place-items:center}
.ic svg{width:22px;height:22px;fill:currentColor}
.rw small,summary small{font-size:14px;opacity:.74}
.rw.star small{opacity:1}
.go{width:18px;height:18px;justify-self:center;opacity:.6}
.down{rotate:90deg}
[open] .down{rotate:-90deg}
.in{padding:4px 14px 14px}
.stores{grid-template-columns:repeat(auto-fit,minmax(88px,1fr))}
.stores a{border-radius:10px;background:#ffffff1a;padding:0 4px;font-size:15px}
.stores a:hover,.shows a:hover u{background:#ffffff33}
.shows>:last-child{border-bottom:0}
.shows time{font:700 22px/1 "Instrument Sans",system-ui,sans-serif}
.shows time small{font:500 14px/1.3 "Instrument Sans",system-ui,sans-serif}
.shows u{border-radius:10px;background:#ffffff1f}
.say{padding:14px 12px;text-align:center}
.say h2{font:700 20px/1.2 "Instrument Sans",system-ui,sans-serif;letter-spacing:-.01em;margin-bottom:6px}
.hear{--sound:var(--btn);--round:14px;padding-top:6px}
.hear h2{font:700 20px/1.2 "Instrument Sans",system-ui,sans-serif;letter-spacing:-.01em;margin-bottom:10px;text-align:center}
.pg .made{gap:4px 18px;padding:20px 20px 24px;color:#ffffffc4}
.made span{flex-basis:100%;display:grid;justify-items:center}
.pg .made span a{background:#fff;color:#0b0a0d;text-decoration:none;font-weight:600;font-size:15.5px;padding:12px 22px;border-radius:30px}
@container(min-width:900px){.head{padding-top:96px}.pic{width:112px;height:112px}.list{max-width:632px;padding-top:22px}}
`,
};
