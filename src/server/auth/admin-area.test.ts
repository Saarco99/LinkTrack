import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const AREA = join(process.cwd(), "src/app/(app)/admin");
const files = readdirSync(AREA, { recursive: true, encoding: "utf8" }).filter(
  (path) => /(?:^|\/)(?:page|layout)\.tsx$/.test(path) || /actions\.ts$/.test(path),
);

/** The first statement of every function a file exports, without its comments. */
function firstStatements(source: string): string[] {
  return source
    .split(/^export (?:default )?async function /m)
    .slice(1)
    .map((rest) => {
      const body = rest.slice(rest.search(/\{\n/) + 2);
      return body.replace(/^(?:\s*\/\/.*\n)+/, "").trim();
    });
}

// The page's own check matters most: moving inside the area does not run the
// layout again, so the layout alone would not stop anyone.
describe("the admin area", () => {
  it("finds its pages and actions", () => {
    expect(files.filter((path) => path.endsWith("page.tsx")).length).toBeGreaterThanOrEqual(11);
    expect(files.filter((path) => path.endsWith("actions.ts")).length).toBeGreaterThanOrEqual(6);
  });

  it.each(files)("%s checks for an admin before anything else", (path) => {
    const source = readFileSync(join(AREA, path), "utf8");
    const statements = firstStatements(source);
    expect(statements.length).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(statement).toMatch(/^(?:const \{ user(?:: \w+)? \} = )?await requireAdmin\(/);
    }
    // Any other way to export a function would slip past the check above.
    expect(source).not.toMatch(
      /^export (?:default (?!async function)|function|const \w+ = (?:async|\())/m,
    );
  });
});
