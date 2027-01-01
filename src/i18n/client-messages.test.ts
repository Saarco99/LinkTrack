import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CLIENT_MESSAGES,
  pickMessages,
  ROOT_MESSAGES,
  type ClientMessageArea,
} from "@/i18n/client-messages";
import { locales } from "@/i18n/config";
import en from "@/i18n/messages/en.json";
import appTextsLoader from "../../scripts/app-texts-loader.mjs";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const APP = path.join(SRC, "app");

/** The folder whose layout provides each area's messages. */
const AREA_FOLDERS: Record<ClientMessageArea, string> = {
  listen: "l/[token]",
  catalog: "c/[token]",
  auth: "(auth)",
  join: "join/[token]",
  pool: "pool",
  app: "(app)",
};
const AREAS = Object.keys(AREA_FOLDERS) as ClientMessageArea[];

const ROUTE_FILE =
  /^(?:page|layout|template|default|loading|error|global-error|not-found|forbidden|unauthorized)\.tsx$/;
const LEADING_COMMENTS = String.raw`^(?:\s|//.*|/\*[\s\S]*?\*/)*`;
const USE_CLIENT = new RegExp(`${LEADING_COMMENTS}["']use client["']`);
const USE_SERVER = new RegExp(`${LEADING_COMMENTS}["']use server["']`);
// Static imports and re-exports, except type-only ones, and import().
const IMPORT =
  /^\s*(?:import|export)\s+(?!type\b)(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm;

const PLAIN_IMPORT = /^\s*import\s*(?:type\s*)?\{[^}]*\}\s*from\s*["']next-intl["']/gm;

const read = (file: string) => readFileSync(file, "utf8");

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? path.resolve(path.dirname(from), specifier)
      : null;
  if (base === null) return null;
  const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
    (file) => existsSync(file) && statSync(file).isFile(),
  );
  // A specifier this cannot follow would hide the components behind it.
  if (!found) throw new Error(`${from} imports ${specifier}, which was not found`);
  return /\.tsx?$/.test(found) ? found : null;
}

/** Every module the browser runs for these route files: a client module and all it imports. */
function clientModules(routeFiles: readonly string[]): Set<string> {
  const client = new Set<string>();
  const seen = new Set<string>();
  const visit = (file: string, importedByClient: boolean) => {
    const source = read(file);
    // The browser only gets a reference to a Server Action.
    if (USE_SERVER.test(source)) return;
    const isClient = importedByClient || USE_CLIENT.test(source);
    const key = `${isClient}:${file}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (isClient) client.add(file);
    for (const match of source.matchAll(IMPORT)) {
      const target = resolveImport(file, match[1] ?? match[2] ?? "");
      if (target) visit(target, isClient);
    }
  };
  for (const file of routeFiles) visit(file, false);
  return client;
}

/**
 * The message paths a client module reads. `useTranslations("a.b")` needs all
 * of `a.b`. Without a namespace, every message key written in the module
 * counts; a key with a `${part}` needs everything the part can name.
 */
function messagePaths(file: string, source = read(file)): string[] {
  if (/\buseMessages\(|\bcreateTranslator\(/.test(source)) {
    throw new Error(`${file} reads messages in a way this test cannot follow`);
  }
  // Whatever is left after the plain import and the plain calls is an alias,
  // a type argument or a re-export, and would hide the namespace.
  const unfollowed = source
    // Comments may name the hook. Only those that start a line, so a string
    // such as "audio/*" never hides the code after it.
    .replace(/^\s*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gm, "")
    .replace(PLAIN_IMPORT, (statement) => statement.replace(/\buseTranslations\b(?!\s+as\b)/, ""))
    .replace(/\buseTranslations\(/g, "")
    // Only names the translator's type; it reads nothing.
    .replace(/\btypeof useTranslations\b/g, "");
  if (/\buseTranslations\b/.test(unfollowed)) {
    throw new Error(
      `${file}: import useTranslations under its own name and call it as useTranslations("namespace")`,
    );
  }
  return [...source.matchAll(/\buseTranslations\(([^)]*)\)/g)].flatMap(([, argument = ""]) => {
    if (argument.trim() === "") return fullKeys(file, source);
    const namespace = /^\s*["']([\w.]+)["']\s*,?\s*$/.exec(argument)?.[1];
    if (!namespace) throw new Error(`${file}: useTranslations(${argument}) is not a plain string`);
    return [namespace];
  });
}

function fullKeys(file: string, source: string): string[] {
  const topLevel = Object.keys(en).join("|");
  const keys = [...source.matchAll(new RegExp(`["'\`]((?:${topLevel})(?:\\.\\w+)+)`, "g"))];
  if (keys.length === 0) throw new Error(`${file}: useTranslations() without a message key`);
  return keys.map((match) => match[1] ?? "");
}

function routeFilesByArea(): Record<ClientMessageArea | "none", string[]> {
  const files: Record<ClientMessageArea | "none", string[]> = {
    listen: [],
    catalog: [],
    auth: [],
    join: [],
    pool: [],
    app: [],
    none: [],
  };
  for (const entry of readdirSync(APP, { recursive: true, encoding: "utf8" })) {
    if (!ROUTE_FILE.test(path.basename(entry))) continue;
    const area = AREAS.find((name) => entry.startsWith(`${AREA_FOLDERS[name]}/`)) ?? "none";
    files[area].push(path.join(APP, entry));
  }
  return files;
}

const covers = (listed: string, needed: string) =>
  needed === listed || needed.startsWith(`${listed}.`);

const routeFiles = routeFilesByArea();

/** Each needed path with one module that needs it, for a readable failure. */
function neededIn(area: ClientMessageArea | "none"): Map<string, string> {
  const needed = new Map<string, string>();
  for (const file of clientModules(routeFiles[area])) {
    for (const name of messagePaths(file)) needed.set(name, path.relative(SRC, file));
  }
  return needed;
}

describe("client messages", () => {
  it.each(AREAS)("gives the %s area every message its client components read", (area) => {
    const missing = [...neededIn(area)].filter(
      ([name]) => !CLIENT_MESSAGES[area].some((listed) => covers(listed, name)),
    );
    expect(missing).toEqual([]);
  });

  it.each(AREAS)("sends the %s area nothing its client components do not read", (area) => {
    const needed = [...neededIn(area).keys()];
    const listed: readonly string[] = CLIENT_MESSAGES[area];
    expect(listed.filter((name) => !needed.some((need) => covers(name, need)))).toEqual([]);
    // Nor the same path twice, on its own and inside a wider one.
    expect(listed.filter((name) => listed.some((o) => o !== name && covers(o, name)))).toEqual([]);
  });

  it("needs only the error page's messages in the browser outside those areas", () => {
    // These pages get what the root layout's provider has.
    expect([...neededIn("none").keys()]).toEqual(ROOT_MESSAGES);
  });

  it.each(AREAS)("wraps the %s area's layout in its messages", (area) => {
    const layout = read(path.join(APP, AREA_FOLDERS[area], "layout.tsx"));
    expect(layout).toContain(area === "app" ? "<AppTexts>" : `<ClientMessages area="${area}">`);
  });

  it.each(locales)("picks the app's texts in %s while building", async (locale) => {
    const dependencies: string[] = [];
    const code = await appTextsLoader.call({
      resourcePath: path.join(SRC, "i18n", "app-texts", `${locale}.ts`),
      addDependency: (file: string) => dependencies.push(file),
      addBuildDependency: (file: string) => dependencies.push(file),
    });
    const built = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
      default: unknown;
    };
    const written = (await import(`./app-texts/${locale}.ts`)) as { default: unknown };
    expect(built.default).toEqual(written.default);
    // So a changed text or list shows at once in development, and never an old one.
    expect(dependencies).toEqual([
      path.join(SRC, "i18n", "messages", `${locale}.json`),
      path.join(SRC, "i18n", "client-messages.ts"),
    ]);
  });

  it("follows imports to the components it is about", () => {
    const names = (area: ClientMessageArea) =>
      [...clientModules(routeFiles[area])].map((file) => path.relative(SRC, file));
    expect(names("listen")).toEqual(
      expect.arrayContaining([
        "components/listen/listening-player.tsx",
        "components/listen/feedback-form.tsx",
        // No "use client" of its own: a hook a client component imports.
        "components/use-error-text.ts",
      ]),
    );
    expect(names("app")).toContain("components/app-nav.tsx");
    expect(names("listen")).not.toContain("components/app-nav.tsx");
  });
});

describe("a recipient's page", () => {
  // A DJ opens it once, often on a slow phone: checking input is the server's job.
  it.each(["listen", "catalog"] as const)("does not load Zod in the %s area", (area) => {
    const users = [...clientModules(routeFiles[area])].filter((file) =>
      /^import (?!type\b).*from "zod"/m.test(read(file)),
    );
    expect(users.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});

describe("messagePaths", () => {
  const IMPORT_LINE = 'import { useFormatter, useTranslations } from "next-intl";\n';
  const pathsIn = (source: string) => messagePaths("example.tsx", source);

  it("reads plain calls, and every key when there is no namespace", () => {
    expect(pathsIn(`${IMPORT_LINE}const t = useTranslations("nav");`)).toEqual(["nav"]);
    expect(
      pathsIn(
        `${IMPORT_LINE}const t = useTranslations(); t("forms.saved"); t(\`auth.errors.\${key}\`);`,
      ),
    ).toEqual(["forms.saved", "auth.errors"]);
  });

  it("allows comments that name the hook", () => {
    const comments =
      "/*\n * No hooks but useTranslations.\n */\n// useTranslations as in the page\n";
    expect(pathsIn(`${comments}${IMPORT_LINE}useTranslations("nav");`)).toEqual(["nav"]);
  });

  it("allows naming the translator's type", () => {
    const type = 'type T = ReturnType<typeof useTranslations<"nav">>;';
    expect(pathsIn(`${IMPORT_LINE}${type}\nuseTranslations("nav.menu");`)).toEqual(["nav.menu"]);
    expect(pathsIn(`import type { useTranslations } from "next-intl";\n${type}`)).toEqual([]);
  });

  it.each([
    ["a type argument", `${IMPORT_LINE}const t = useTranslations<"nav">("nav");`],
    [
      "an aliased import",
      'import { useTranslations as useT } from "next-intl";\nconst t = useT("nav");',
    ],
    ["another name for the hook", `${IMPORT_LINE}const useT = useTranslations;\nuseT("nav");`],
    ["a re-export", 'export { useTranslations } from "next-intl";'],
  ])("refuses %s, which would hide the namespace", (_, source) => {
    expect(() => pathsIn(source)).toThrow("import useTranslations under its own name");
  });

  it("refuses a namespace that is not a plain string", () => {
    expect(() => pathsIn(`${IMPORT_LINE}useTranslations(name);`)).toThrow("is not a plain string");
  });
});

describe("pickMessages", () => {
  const messages = { a: { b: { c: "1", d: "2" }, e: "3" }, f: { g: "4" } };

  it("keeps the shape and only the asked paths, siblings included", () => {
    expect(pickMessages(messages, ["a.b.c", "a.e", "f"])).toEqual({
      a: { b: { c: "1" }, e: "3" },
      f: { g: "4" },
    });
  });

  it("leaves the catalog itself unchanged", () => {
    const copy = structuredClone(messages);
    pickMessages(messages, ["f", "a.b", "a.e"]);
    expect(messages).toEqual(copy);
  });

  it("refuses a path that is not in the catalog", () => {
    expect(() => pickMessages(messages, ["a.x"])).toThrow('no messages at "a.x"');
    expect(() => pickMessages(messages, ["x.y"])).toThrow();
  });
});

// An iPhone has one window, and a press on a notification is sent to the page in it.
it("lets every page but those for recipients hear a press on a notification", () => {
  const files = readdirSync(APP, { recursive: true, encoding: "utf8" });
  const hears = (file: string) =>
    [...clientModules([path.join(APP, file)])].some((module) =>
      module.endsWith("/notification-press.ts"),
    );
  const folders = files
    .filter((file) => path.basename(file) === "layout.tsx" && hears(file))
    .map((file) => `${path.dirname(file)}/`);
  const silent = files
    .filter((file) => path.basename(file) === "page.tsx" && !/^[lcr]\//.test(file))
    .filter((file) => !folders.some((folder) => file.startsWith(folder)) && !hears(file));
  expect(silent).toEqual([]);
});

it("keeps the switch for notifications away from recipients", () => {
  const PAGES = [`${AREA_FOLDERS.listen}/`, `${AREA_FOLDERS.catalog}/`, "r/[token]/"];
  const files = readdirSync(APP, { recursive: true, encoding: "utf8" })
    .filter((file) => ROUTE_FILE.test(path.basename(file)))
    .filter((file) => PAGES.some((folder) => file.startsWith(folder)))
    .map((file) => path.join(APP, file));
  expect(files.length).toBeGreaterThan(4);
  const modules = [...clientModules(files)];
  expect(modules.length).toBeGreaterThan(10);
  expect(modules.filter((file) => file.includes("notifications"))).toEqual([]);
});
