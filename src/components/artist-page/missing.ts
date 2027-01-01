import { html, raw } from "./html";

/** The one answer for an address nobody has, a page that is off and one that may not be there. */
export function missingPageDocument(options: {
  texts: { title: string; body: string; home: string };
  locale: string;
  dir: "ltr" | "rtl";
  nonce: string;
}): string {
  const { texts, locale, dir, nonce } = options;
  const css =
    "html{color-scheme:dark;background:#0b0a0d;color:#fff;font:16px/1.5 system-ui,sans-serif}" +
    "body{margin:0;min-height:100svh;display:grid;place-content:center;justify-items:start;gap:14px;padding:24px;box-sizing:border-box}" +
    "h1,p{margin:0}h1{font-size:27px;line-height:1.2}p{opacity:.78}" +
    "a{color:#0b0a0d;background:#fff;font-weight:600;text-decoration:none;padding:12px 22px;border-radius:30px}" +
    "a:focus-visible{outline:3px solid #fff;outline-offset:3px}";
  return html`<!doctype html>
    <html lang="${locale}" dir="${dir}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${texts.title}</title>
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <style nonce="${nonce}">
          ${raw(css)}
        </style>
      </head>
      <body>
        <h1>${texts.title}</h1>
        <p>${texts.body}</p>
        <a href="/">${texts.home}</a>
      </body>
    </html>`.toString();
}
