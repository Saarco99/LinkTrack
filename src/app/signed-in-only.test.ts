import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// An account may have no workspace (ADR-0007), so every way into the artist app
// has to ask for one itself: the layout does not run before a Server Action or
// a route handler, and a page does not wait for its layout. This finds each
// page, action and route by itself; a new one asks, or is named here as public.
// It reads text, so it cannot see whether the answer to the question is used.
const APP = fileURLToPath(new URL(".", import.meta.url));
const ASKS = /\b(?:requireMember|findMember|requireAdmin)\(/;
/** The pool belongs to listeners, with or without a workspace. */
const ASKS_LISTENER = /\b(?:requireListener|findListener|findPoolListener)\(/;
/** Private pools are not there for every listener (ADR-0012). */
const ASKS_PRIVATE = /\b(?:requirePrivatePools|findPrivatePools)\(/;
/** The inbox, and the file with what is in it, are also there for an artist without a listener side (ADR-0008). */
const ASKS_INBOX = /\b(?:requireInbox|findInbox)\(/;
/** Both an artist and a listener have notifications (ADR-0009) and a theme. */
const ASKS_ACCOUNT = /\bfindAccount\(/;
const isInbox = (file: string) => /^pool\/(?:inbox|my-data)\//.test(file);
const asksOf = (file: string) =>
  isInbox(file)
    ? ASKS_INBOX
    : file.startsWith("pool/private/")
      ? ASKS_PRIVATE
      : file.startsWith("pool/")
        ? ASKS_LISTENER
        : /^(?:notifications|theme\.css)\//.test(file)
          ? ASKS_ACCOUNT
          : ASKS;

/** What people without an account reach, and what guards it instead. */
const PUBLIC = [
  /^\(auth\)\/pool-email\/\[key\]\//, // the secret in the daily email about messages: it only turns that off
  /^\(auth\)\/sign-up\/actions\.ts$/, // before there is an account
  /^[cl]\/\[token\]\//, // the secret in a listening or catalog link
  /^api\/auth\//, // Better Auth: signing in and up
  /^api\/billing\/webhook\//, // the payment company's signature
  /^api\/health\//, // up or not, nothing else
  /^join\/\[token\]\//, // the secret in an invitation: joining also asks who is signed in
  /^artist-page\//, // a page that an artist turned on for everybody (services/artist-pages.ts)
  /^artist-(?:background|logo|picture)\//, // pictures on listening pages
  /^notifications\/browser\//, // the secret address of a browser: it only keeps or ends its own notifications
  /^(?:icons\/maskable|launch\/video|theme\.css)\/route\.tsx?$/, // the look of the app
];

/** Pages with fixed help texts only. The menu in the layout still sends the account away. */
const FIXED_TEXT_PAGES = [
  "(app)/help/email/page.tsx",
  "(app)/help/inbox-placement/page.tsx",
  "(app)/help/page.tsx",
];

function filesUnder(folder: string, name: RegExp): string[] {
  return readdirSync(path.join(APP, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => name.test(path.basename(file)))
    .map((file) => path.join(folder, file));
}

/** The code without its comments: a guard that is only mentioned guards nothing. */
const read = (file: string) =>
  readFileSync(path.join(APP, file), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");

const isPublic = (file: string) => PUBLIC.some((one) => one.test(file));

/** Exports the check below cannot follow: `export const POST = …`, `export { GET }`, `export *`. */
const OTHER_EXPORTS =
  /^export (?:const (?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b|\{|\*|default (?!async function|function))/m;

/** Top-level functions of a formatted file, from their first line to the closing brace. */
function functionsOf(source: string): { name: string; exported: boolean; body: string }[] {
  return [
    ...source.matchAll(/^(export )?(?:default )?(?:async )?function (\w+)[\s\S]*?^\}$/gm),
  ].map((match) => ({ name: match[2]!, exported: match[1] !== undefined, body: match[0] }));
}

/** Exported functions that neither ask for a member nor call one in the same file that does. */
function openFunctions(source: string, asks: RegExp): string[] {
  const all = functionsOf(source);
  const guards = new Set(all.filter((one) => asks.test(one.body)).map((one) => one.name));
  return all
    .filter((one) => one.exported && !guards.has(one.name))
    .filter((one) => ![...guards].some((guard) => new RegExp(`\\b${guard}\\(`).test(one.body)))
    .map((one) => one.name);
}

it("every action asks for a member, or is public", () => {
  const files = filesUnder(".", /(?<!\.test)\.tsx?$/).filter((file) =>
    /^\s*["']use server["'];?\s*$/m.test(read(file)),
  );
  expect(files.length).toBeGreaterThan(25);
  const own = files.filter((file) => !isPublic(file));
  const open = own.flatMap((file) =>
    openFunctions(read(file), asksOf(file)).map((name) => `${file}: ${name}`),
  );
  expect(open).toEqual([]);
  // Actions are functions in a file of their own; any other form would slip past the check above.
  const others = own.filter(
    (file) =>
      !/^\s*["']use server["']/.test(read(file)) ||
      /^export const /m.test(read(file)) ||
      OTHER_EXPORTS.test(read(file)),
  );
  expect(others).toEqual([]);
});

it("every route asks for a member, or is public", () => {
  const files = filesUnder(".", /^route\.tsx?$/);
  // No line in the list may be left over, or it could let a later route through.
  expect(
    PUBLIC.filter((one) => !filesUnder(".", /\.tsx?$/).some((file) => one.test(file))),
  ).toEqual([]);
  const own = files.filter((file) => !isPublic(file));
  expect(own.length).toBeGreaterThan(8);
  const open = own.flatMap((file) =>
    openFunctions(read(file), asksOf(file)).map((name) => `${file}: ${name}`),
  );
  expect(open).toEqual([]);
  expect(own.filter((file) => OTHER_EXPORTS.test(read(file)))).toEqual([]);
});

it("every page of the pool asks for a listener", () => {
  const files = filesUnder("pool", /^page\.tsx$/);
  expect(files.length).toBeGreaterThan(2);
  expect(files.filter((file) => !asksOf(file).test(read(file)))).toEqual([]);
});

it("lets nobody but the inbox, and the layout around it, in without a listener side", () => {
  const files = filesUnder(".", /(?<!\.test)\.tsx?$/).filter((file) => ASKS_INBOX.test(read(file)));
  expect(files.filter((file) => !isInbox(file))).toEqual(["pool/layout.tsx"]);
});

it("every page of the artist app asks for a member", () => {
  const files = filesUnder("(app)", /^page\.tsx$/);
  expect(files.length).toBeGreaterThan(40);
  expect(files.filter((file) => !ASKS.test(read(file))).sort()).toEqual(FIXED_TEXT_PAGES);
});
