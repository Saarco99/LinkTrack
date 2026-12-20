// Refreshes the list of throwaway email domains that sign-up refuses:
//   node scripts/update-disposable-domains.mjs
// Source: github.com/disposable-email-domains/disposable-email-domains (CC0 1.0).
import { writeFile } from "node:fs/promises";

const SOURCE =
  "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";
const TARGET = new URL("../src/server/domain/disposable-domains.ts", import.meta.url);

const response = await fetch(SOURCE);
if (!response.ok) throw new Error(`the list answered ${response.status}`);
const domains = (await response.text()).split("\n").filter((line) => /^[a-z0-9.-]+$/.test(line));
if (domains.length < 1000) throw new Error("the list looks broken");

await writeFile(
  TARGET,
  `// Made by scripts/update-disposable-domains.mjs. Do not edit by hand.
// Source: github.com/disposable-email-domains/disposable-email-domains (CC0 1.0).
export const DISPOSABLE_DOMAINS = \`
${domains.join("\n")}
\`;
`,
);
