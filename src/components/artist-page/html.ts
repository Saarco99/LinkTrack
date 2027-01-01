/*
 * The artist pages are written as HTML by LinkTrack itself (ADR-0010): with
 * React they would bring more than 100 kB of script for a page that only has
 * links. Everything an artist typed goes through `html`, which makes text of
 * it, so there is one place to get it right.
 */

/** Text that is HTML already. Only `html` and `raw` make it. */
export class Html {
  constructor(private readonly text: string) {}
  toString(): string {
    return this.text;
  }
}

export type Child = Html | string | number | false | null | undefined | readonly Child[];

const ESCAPED: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function written(child: Child): string {
  if (child instanceof Html) return child.toString();
  if (Array.isArray(child)) return (child as readonly Child[]).map(written).join("");
  if (child === null || child === undefined || child === false) return "";
  return String(child).replace(/[&<>"']/g, (letter) => ESCAPED[letter] ?? letter);
}

/** `html\`<b>${name}</b>\`` with the name as text. Attributes need their quotes. */
export function html(strings: TemplateStringsArray, ...children: Child[]): Html {
  return new Html(
    strings.reduce((before, string, index) => before + written(children[index - 1]) + string),
  );
}

/** For HTML of our own, never for anything that somebody typed. */
export const raw = (text: string): Html => new Html(text);

/** An address for a style sheet inside the page. */
export const cssUrl = (address: string): string =>
  `url("${address.replace(
    /["\\()<>{}\s]/g,
    (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  )}")`;
