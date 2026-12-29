import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// An account may have no workspace (ADR-0007), so every way into the artist app
// has to ask for one itself: the layout does not run before a Server Action or
// a route handler, and a page does not wait for its layout. This finds each
// page, action and route by itself, so a new one is covered from the start.
const APP = fileURLToPath(new URL(".", import.meta.url));
const ASKS = /\b(?:requireMember|findMember|requireAdmin)\(/;

/** Routes under /api that answer people without a workspace, and what guards them instead. */
const OPEN_ROUTES = [
  "api/auth/[...all]/route.ts", // Better Auth: signing in and up
  "api/billing/webhook/route.ts", // the payment company's signature
  "api/health/route.ts", // up or not, nothing else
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

const read = (file: string) => readFileSync(path.join(APP, file), "utf8");

/** Top-level functions of a formatted file, from their first line to the closing brace. */
function functionsOf(source: string): { name: string; exported: boolean; body: string }[] {
  return [
    ...source.matchAll(/^(export )?(?:default )?(?:async )?function (\w+)[\s\S]*?^\}$/gm),
  ].map((match) => ({ name: match[2]!, exported: match[1] !== undefined, body: match[0] }));
}

/** Exported functions that neither ask for a member nor call one in the same file that does. */
function openFunctions(source: string): string[] {
  const all = functionsOf(source);
  const guards = new Set(all.filter((one) => ASKS.test(one.body)).map((one) => one.name));
  return all
    .filter((one) => one.exported && !guards.has(one.name))
    .filter((one) => ![...guards].some((guard) => new RegExp(`\\b${guard}\\(`).test(one.body)))
    .map((one) => one.name);
}

it("every action of the artist app asks for a member", () => {
  const files = filesUnder("(app)", /\.ts$/).filter((file) => /^"use server";/m.test(read(file)));
  expect(files.length).toBeGreaterThan(20);
  const open = files.flatMap((file) => openFunctions(read(file)).map((name) => `${file}: ${name}`));
  expect(open).toEqual([]);
  // Actions are functions here; a `const` one would slip past the check above.
  expect(files.filter((file) => /^export const /m.test(read(file)))).toEqual([]);
});

it("every route of the artist app asks for a member", () => {
  const files = [...filesUnder("api", /^route\.ts$/), ...filesUnder("(app)", /^route\.ts$/)];
  expect(files).toEqual(expect.arrayContaining(OPEN_ROUTES));
  const open = files
    .filter((file) => !OPEN_ROUTES.includes(file))
    .flatMap((file) => openFunctions(read(file)).map((name) => `${file}: ${name}`));
  expect(open).toEqual([]);
});

it("every page, action and route of the pool asks for a listener", () => {
  const files = filesUnder("pool", /^(?:page\.tsx|route\.ts|actions\.ts)$/);
  expect(files.length).toBeGreaterThan(5);
  const asks = /\b(?:requireListener|findListener)\(/;
  expect(files.filter((file) => !asks.test(read(file)))).toEqual([]);
  const actions = files.filter((file) => file.endsWith("actions.ts"));
  const open = actions.flatMap((file) =>
    functionsOf(read(file)).filter((one) => one.exported && !asks.test(one.body)),
  );
  expect(open).toEqual([]);
});

it("every page of the artist app asks for a member", () => {
  const files = filesUnder("(app)", /^page\.tsx$/);
  expect(files.length).toBeGreaterThan(40);
  expect(files.filter((file) => !ASKS.test(read(file))).sort()).toEqual(FIXED_TEXT_PAGES);
});
