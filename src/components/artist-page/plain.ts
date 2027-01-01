import { html, raw, type Html } from "./html";

/** What every page beside an artist page needs to know. */
export interface PlainPage {
  title: string;
  locale: string;
  dir: "ltr" | "rtl";
  nonce: string;
}

const BASE_CSS =
  "html{color-scheme:dark;background:#0b0a0d;color:#fff;font:16px/1.5 system-ui,sans-serif}" +
  "body{margin:0;min-height:100svh;display:grid;place-content:center;justify-items:start;gap:14px;padding:24px;box-sizing:border-box}" +
  "h1,p{margin:0;overflow-wrap:anywhere}h1{font-size:27px;line-height:1.2}p{opacity:.78}" +
  ".go{color:#0b0a0d;background:#fff;font:inherit;font-weight:600;text-decoration:none;padding:12px 22px;border:0;border-radius:30px;cursor:pointer}" +
  ":focus-visible{outline:3px solid #fff;outline-offset:3px}";

/** A small page in LinkTrack's own words, which belongs to no artist and to no search engine. */
export function plainDocument({ title, locale, dir, nonce }: PlainPage, body: Html, css = "") {
  return html`<!doctype html>
    <html lang="${locale}" dir="${dir}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${title}</title>
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <style nonce="${nonce}">
          ${raw(BASE_CSS + css)}
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`.toString();
}
