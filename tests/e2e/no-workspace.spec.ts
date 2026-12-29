import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { query } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

const APP_PAGES = path.join(process.cwd(), "src/app/(app)");

/** The address of every page of the artist app, with a made-up id where one belongs. */
function pagesOfTheApp(): string[] {
  return readdirSync(APP_PAGES, { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "page.tsx")
    .map(
      (file) =>
        "/" +
        path
          .dirname(file)
          .split(path.sep)
          .filter((part) => !part.startsWith("("))
          .map((part) => (part.startsWith("[") ? crypto.randomUUID() : part))
          .join("/"),
    )
    .sort();
}

// An account may have no workspace (ADR-0007): it never sees an artist or admin page.
// The menu around the pages sends it away too, so whether each page asks by
// itself is checked in src/app/signed-in-only.test.ts.
test("an account without a workspace gets no page of the artist app", async ({ page }) => {
  test.setTimeout(120_000);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await query(`delete from workspace where id = $1`, [workspaceId]);

  const pages = pagesOfTheApp();
  expect(pages.length).toBeGreaterThan(40);
  for (const address of pages) {
    await page.goto(address);
    await expect(page, address).toHaveURL(/\/no-workspace$/);
  }
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  const answer = await page.request.get("/api/contacts/export", { maxRedirects: 0 });
  expect(answer.status()).toBe(401);
});
