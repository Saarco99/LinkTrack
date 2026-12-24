import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const APP = fileURLToPath(new URL(".", import.meta.url));

// Pages and layouts for recipients have no static shell (see l/[token]/layout.tsx).
// Next.js checks each page on its own, whatever its layout says, so one without
// this line logs an error on the dev server at every visit.
it.each(["l/[token]", "c/[token]", "r/[token]"])("every page of /%s may wait", (folder) => {
  const files = readdirSync(path.join(APP, folder), { recursive: true, encoding: "utf8" }).filter(
    (file) => /^(?:page|layout)\.tsx$/.test(path.basename(file)),
  );
  expect(files).toEqual(expect.arrayContaining(["layout.tsx", "page.tsx"]));
  const missing = files.filter(
    (file) =>
      !/^export const instant = false;$/m.test(readFileSync(path.join(APP, folder, file), "utf8")),
  );
  expect(missing).toEqual([]);
});
