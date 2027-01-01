import type { ShownPart } from "@/server/domain/artist-page/parts";
import { nameFit, reportPath } from "@/server/domain/artist-page/view";
import { ANTON, SANS } from "../fonts";
import { html, type Child, type Html } from "../html";
import { ARROW } from "../icons";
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

/* The photo fills the top, and the name stands on it, as large as it can be. */

const title = (text: string, note: Child = null): Html =>
  html`<span><span>${own(text)}</span>${note}</span>`;

function part(one: ShownPart, context: PageContext): Html {
  const { view, texts, booking } = context;
  switch (one.kind) {
    case "link":
      return html`<a
        class="lk${one.standsOut ? " star" : ""}${one.picture ? "" : " bare"}"
        href="${one.url}"
        rel="${REL}"
        >${one.picture ? cover(one.picture) : null}${title(one.title, small(one.note))}${ARROW}</a
      >`;
    case "release":
      return html`<section class="rel">
        ${one.picture ? cover(one.picture, texts.cover(one.title)) : null}
        <div>
          <div>
            <h2>${own(one.title)}</h2>
            ${one.note ? html`<p>${own(one.note)}</p>` : null}
          </div>
          ${shopButtons(one, context)}
        </div>
      </section>`;
    case "shows":
      return html`<section>
        <h2>${own(one.title)}</h2>
        ${showList(one, context)}
      </section>`;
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
        ? html`<a class="lk bare" id="booking" href="${mailto(booking.email)}"
            >${title(booking.email, small(texts.bookingHint))}</a
          >`
        : html`<form method="post" action="${bookingPath(view.address, one.id)}#booking">
            <button class="lk bare">${title(one.title)}${ARROW}</button>
          </form>`;
  }
}

/** The line is as wide as the page on a phone; beside the photo on a computer, a good half less. */
const nameSize = (name: string): string => {
  const { fit, share, lead } = nameFit(name);
  return `.head{--fit:${fit};--share:${share};--lead:${lead}}`;
};

export const headliner: LookDesign = {
  colors: { ground: "#0c0a0d", text: "#fff6ee", button: "#211b24" },
  fonts: [ANTON, SANS],
  head: (context) => {
    const { name, line, picture } = context.view;
    return html`<header class="head${picture ? "" : " plain"}">
      ${picture ? html`<img class="pic" src="${picture}" alt="" />` : null}
      <h1>${own(name)}</h1>
      ${line ? html`<p>${own(line)}</p>` : null}${profileIcons(context)}
    </header>`;
  },
  part,
  footer: (context) => {
    const { view, texts } = context;
    return html`<footer class="made">
      <a href="/">${texts.made}</a><a href="/privacy">${texts.privacy}</a
      ><a href="${reportPath(view.address)}" rel="nofollow">${texts.report}</a>
      <p>${countedNote(context)}</p>
    </footer>`;
  },
  variables: ({ name }) => nameSize(name),
  css: `
.head{position:relative;display:grid;min-height:min(146cqw,760px);align-content:end;padding:28px 20px 4px}
.head.plain{min-height:0;padding-top:72px}
.pic{position:absolute;inset:0 0 auto;width:100%;height:82%;z-index:-2;object-position:50% 40%}
.head:not(.plain)::before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(transparent 46%,color-mix(in srgb,var(--ground) 62%,transparent) 66%,var(--ground) 82%)}
.head h1{--line:calc(100cqw - 40px);font:700 min(calc(23cqw*var(--share)),150px,calc(var(--line)*var(--fit)))/var(--lead) Anton,Impact,system-ui,sans-serif;text-transform:uppercase}
.head p{font-size:16.5px;opacity:.86;max-width:34em;margin:12px 0 6px}
.pg h2{font:700 27px/1.15 Anton,Impact,system-ui,sans-serif;text-transform:uppercase}
.list{gap:14px;padding:22px 20px 20px;max-width:640px}
.lk{display:grid;grid-template-columns:auto minmax(0,1fr) 20px;align-items:center;gap:14px;min-height:64px;width:100%;padding:8px 18px 8px 10px;background:var(--btn);border-radius:4px;font-weight:600;font-size:17px;line-height:1.25;overflow-wrap:anywhere}
[dir=rtl] .lk{padding:8px 10px 8px 18px}
.pg button.lk{background:var(--btn);font:600 17px/1.25 "Instrument Sans",system-ui,sans-serif;text-align:start}
.lk img{width:48px;height:48px;object-fit:cover;border-radius:4px}
.pg .lk.bare{grid-template-columns:minmax(0,1fr) 20px;padding-inline:18px}
.lk>span>span{display:block}
.lk .go{width:18px;height:18px}
.lk:hover{filter:brightness(1.18)}
.lk.star{background:var(--accent);color:var(--on-accent)}
.lk.star:hover{filter:brightness(.92)}
.lk small{font-size:14.5px;opacity:.8}
.lk.star small{opacity:1}
.rel{background:var(--btn);border-radius:4px;overflow:hidden}
.rel>img{width:100%;aspect-ratio:1;object-fit:cover;display:block}
.rel>div{padding:16px 18px 18px;display:grid;gap:12px}
.rel p{font-size:15.5px;opacity:.85}
.stores{grid-template-columns:1fr 1fr}
.stores a{border-radius:4px;background:var(--accent);color:var(--on-accent);padding:0 8px}
.pg .stores a:nth-child(n+2){background:none;color:inherit;box-shadow:inset 0 0 0 2px color-mix(in srgb,currentColor 40%,transparent)}
.stores a:first-child:nth-last-child(odd){grid-column:1/-1}
.shows{margin-top:10px;border-top:1px solid color-mix(in srgb,currentColor 30%,transparent)}
.shows time{font:700 32px/1 Anton,Impact,system-ui,sans-serif}
.shows time small{font:500 14px/1.3 "Instrument Sans",system-ui,sans-serif}
.shows u{border-radius:4px;background:var(--accent);color:var(--on-accent)}
.say h2+p{margin-top:6px}
.hear{--sound:var(--btn);--round:4px}
.hear h2{margin-bottom:10px}
.pg .made{gap:18px;padding:18px 20px 24px;opacity:.72}
@container(min-width:900px){
.list{max-width:660px;padding-top:30px}
.head:not(.plain){--start:max(40px,calc(50cqw - 600px));min-height:min(52cqw,680px);padding-block:40px 34px;padding-inline:var(--start) 52cqw}
.head:not(.plain) h1{--line:calc(48cqw - var(--start));font-size:min(calc(12cqw*var(--share)),170px,calc(var(--line)*var(--fit)))}
.head.plain{max-width:660px;width:100%;margin-inline:auto}
.head.plain h1{--line:620px}
.pic{inset-block:0;inset-inline:auto 0;width:58%;height:100%;object-position:50% 34%}
.head:not(.plain)::before{background:linear-gradient(90deg,var(--ground) 42%,transparent 66%),linear-gradient(transparent 72%,var(--ground))}
[dir=rtl] .head:not(.plain)::before{background:linear-gradient(270deg,var(--ground) 42%,transparent 66%),linear-gradient(transparent 72%,var(--ground))}
}
`,
};
