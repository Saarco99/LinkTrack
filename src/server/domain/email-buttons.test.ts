import { describe, expect, it } from "vitest";
import { emailHtml, emailLines } from "./email-buttons";

const LISTEN = "https://promo.example.com/l/AAAAAAAAAAAAAAAAAAAAAA";
const CATALOG = "https://promo.example.com/c/BBBBBBBBBBBBBBBBBBBBBB";
const OPT_OUT = "https://promo.example.com/l/AAAAAAAAAAAAAAAAAAAAAA/opt-out";

const body = [
  "Hi Avery <3,",
  "",
  `Listen here: ${LISTEN}`,
  `More of my music: ${CATALOG}`,
  "",
  `Not for you? ${OPT_OUT}`,
].join("\n");

const buttons = [
  { url: LISTEN, label: "Listen" },
  { url: CATALOG, label: "Hear more of my music" },
];

describe("emailLines", () => {
  it("turns our links into buttons and keeps the words around them", () => {
    const lines = emailLines(body, buttons);
    expect(lines[2]).toEqual([
      { kind: "text", text: "Listen here: " },
      { kind: "button", url: LISTEN, label: "Listen" },
    ]);
    expect(lines[3]).toEqual([
      { kind: "text", text: "More of my music: " },
      { kind: "button", url: CATALOG, label: "Hear more of my music" },
    ]);
  });

  it("keeps any other address as a plain link, whole", () => {
    expect(emailLines(body, buttons)[5]).toEqual([
      { kind: "text", text: "Not for you? " },
      { kind: "link", url: OPT_OUT },
    ]);
  });

  it("leaves punctuation after a link as words, so the button still opens the page", () => {
    expect(emailLines(`Here it is: ${LISTEN}.`, buttons)[0]).toEqual([
      { kind: "text", text: "Here it is: " },
      { kind: "button", url: LISTEN, label: "Listen" },
      { kind: "text", text: "." },
    ]);
    expect(emailLines(`(${CATALOG}), or ${LISTEN}!`, buttons)[0]).toEqual([
      { kind: "text", text: "(" },
      { kind: "button", url: CATALOG, label: "Hear more of my music" },
      { kind: "text", text: "), or " },
      { kind: "button", url: LISTEN, label: "Listen" },
      { kind: "text", text: "!" },
    ]);
    expect(emailLines(`See ${OPT_OUT}.`, buttons)[0]).toEqual([
      { kind: "text", text: "See " },
      { kind: "link", url: OPT_OUT },
      { kind: "text", text: "." },
    ]);
  });

  it("keeps empty lines", () => {
    expect(emailLines(body, buttons)[1]).toEqual([]);
  });
});

describe("emailHtml", () => {
  const html = emailHtml(emailLines(body, buttons));

  it("escapes the text", () => {
    expect(html).toContain("Hi Avery &lt;3,");
    expect(html).not.toContain("<3");
  });

  it("links only to addresses that are in the text", () => {
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    expect(hrefs.sort()).toEqual([CATALOG, LISTEN, OPT_OUT].sort());
  });

  it("has no pictures, remote content or scripts", () => {
    expect(html).not.toMatch(/<img|<script|src=|url\(|@import|<link /i);
  });

  it("works in light and dark mail apps", () => {
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
  });

  it("draws buttons in LinkTrack orange with dark words, readable on any background", () => {
    const button = html.match(/<a href="[^"]*" class="lt-button" style="([^"]*)">/)?.[1] ?? "";
    expect(button).toContain("background:#ff7527");
    expect(button).toContain("color:#170d08");
    expect(button).toContain("border:1px solid #a63c0c");
  });

  it("brightens the button edge in dark mail apps", () => {
    expect(html).toMatch(
      /@media \(prefers-color-scheme: dark\)\s*\{\s*\.lt-button \{[^}]*border-color:#ff8a40/,
    );
  });
});
