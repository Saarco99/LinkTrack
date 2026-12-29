import { expect, test } from "@playwright/test";
import en from "../../src/i18n/messages/en.json" with { type: "json" };
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

test("the app's texts come once in a file, and are in the page before it loads", async ({
  page,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  const scripts: string[] = [];
  page.on("response", async (response) => {
    if (!response.url().includes("/_next/static/chunks/")) return;
    if ((await response.text().catch(() => "")).includes(en.uploads.closeLabel)) {
      scripts.push(response.headers()["cache-control"] ?? "");
    }
  });
  await page.goto("/dashboard");
  await page.waitForLoadState("networkidle");
  // Kept by the browser: the file gets a new name when a text changes.
  expect(scripts).toEqual([expect.stringContaining("immutable")]);

  const html = await (await page.request.get("/dashboard")).text();
  // A text of another page, and one that a client component of this page shows.
  expect(html).not.toContain(en.uploads.closeLabel);
  expect(html).toContain(en.nav.contacts);
});
