/*
 * The optional HTML part of an email (Pro and Max, off by default): the same
 * words as the plain text, with LinkTrack's links as buttons. No pictures, no
 * remote content, no tracking pixel and no link that is not in the text. The
 * plain-text part stays exactly as it is, so mail apps that prefer it lose
 * nothing. Pure, so the review screen can show the same lines.
 */

export type EmailPart =
  | { kind: "text"; text: string }
  /** An address the text holds, kept as a plain link. */
  | { kind: "link"; url: string }
  | { kind: "button"; url: string; label: string };

export type EmailLine = EmailPart[];

export interface EmailButton {
  url: string;
  label: string;
}

const ADDRESS = /https?:\/\/[^\s<>"]+/g;
// Punctuation that ends a sentence or closes brackets around a link is not
// part of it: kept, it would make the button's address a closed page.
const TRAILING = /[.,;:!?)\]'"]+$/;

/** The text line by line, with the given addresses as buttons and any other as a link. */
export function emailLines(body: string, buttons: readonly EmailButton[]): EmailLine[] {
  return body.split("\n").map((line) => {
    const parts: EmailPart[] = [];
    let at = 0;
    for (const match of line.matchAll(ADDRESS)) {
      if (match.index > at) parts.push({ kind: "text", text: line.slice(at, match.index) });
      const url = match[0].replace(TRAILING, "");
      const button = buttons.find((candidate) => candidate.url === url);
      parts.push(button ? { kind: "button", url, label: button.label } : { kind: "link", url });
      at = match.index + url.length;
    }
    if (at < line.length) parts.push({ kind: "text", text: line.slice(at) });
    return parts;
  });
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

// LinkTrack's orange with near-black words: mid-bright, so it reads on white
// and on dark mail backgrounds, and apps that flip colours in dark mode leave
// it visible. The darker edge keeps its shape on white; dark mail apps that
// read <style> get a brighter edge instead.
const BUTTON_STYLE =
  "display:inline-block;margin:6px 0;padding:12px 20px;background:#ff7527;color:#170d08;" +
  "border:1px solid #a63c0c;border-radius:8px;font-weight:700;letter-spacing:0.2px;" +
  "text-decoration:none";
const DARK_STYLE =
  "@media (prefers-color-scheme: dark) { .lt-button { border-color:#ff8a40 !important; } }";
const BODY_STYLE =
  "margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5";

function partHtml(part: EmailPart): string {
  switch (part.kind) {
    case "text":
      return escape(part.text);
    case "link":
      return `<a href="${escape(part.url)}">${escape(part.url)}</a>`;
    case "button":
      return `<a href="${escape(part.url)}" class="lt-button" style="${BUTTON_STYLE}">${escape(part.label)}</a>`;
  }
}

/** A whole, minimal HTML document for the lines. */
export function emailHtml(lines: readonly EmailLine[]): string {
  const content = lines.map((line) => line.map(partHtml).join("")).join("<br>\n");
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="supported-color-schemes" content="light dark">',
    `<style>${DARK_STYLE}</style>`,
    `</head><body style="${BODY_STYLE}">`,
    content,
    "</body></html>",
  ].join("\n");
}
