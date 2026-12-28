import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLIENT_MESSAGES, pickMessages } from "../src/i18n/client-messages.ts";

const PICKED = fileURLToPath(new URL("../src/i18n/client-messages.ts", import.meta.url));
const MESSAGES = fileURLToPath(new URL("../src/i18n/messages/", import.meta.url));

/**
 * Turbopack loader for src/i18n/app-texts/<language>.ts: gives the texts the
 * app's client components read, picked while building (next.config.ts).
 */
export default async function appTextsLoader() {
  const catalog = path.join(MESSAGES, `${path.parse(this.resourcePath).name}.json`);
  this.addDependency(catalog);
  // The list of picked texts is code of this loader, which then has to load again.
  this.addBuildDependency(PICKED);
  const texts = pickMessages(JSON.parse(await readFile(catalog, "utf8")), CLIENT_MESSAGES.app);
  // Browsers read a long JSON string faster than the same object as code.
  return `export default JSON.parse(${JSON.stringify(JSON.stringify(texts))});\n`;
}
