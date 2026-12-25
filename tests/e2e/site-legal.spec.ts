import { expect, test, type Page } from "@playwright/test";
import { clearLegalPages, setPlatformAccess } from "./support/admin";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

test.beforeEach(clearLegalPages);
test.afterEach(clearLegalPages);

/** Next.js streams its shell first, so the not-found page has a 200 status and a noindex tag. */
async function expectNotFound(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.locator('meta[name="robots"][content="noindex"]')).toHaveCount(1);
}

async function signInAsAdmin(page: Page) {
  const { userId } = await signInAsNewMember(page);
  await setPlatformAccess(userId, { admin: true, twoFactor: true });
}

test("without published pages, visitors see today's privacy page and nothing else", async ({
  page,
}) => {
  await expectNotFound(page, "/terms");
  await expectNotFound(page, "/refunds");
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
  for (const section of ["Your account", "Signing in with Google", "No selling, no ads"]) {
    await expect(page.getByRole("heading", { name: section })).toBeVisible();
  }
  await expect(page.getByText("Contact the person who runs this LinkTrack.")).toBeVisible();
  await expect(page.getByText("Last updated")).toHaveCount(0);

  await page.goto("/sign-in");
  await expect(page.getByRole("link", { name: "Privacy policy" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Terms of service" })).toHaveCount(0);
});

test("artists cannot open the legal pages editor", async ({ page }) => {
  await signInAsNewMember(page);
  for (const path of ["/admin/legal", "/admin/legal/terms"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByLabel("Page text")).toHaveCount(0);
  }
});

test("an admin finishes a template, publishes it, and visitors read it", async ({
  page,
  browser,
}) => {
  const visitor = await (await browser.newContext()).newPage();
  await signInAsAdmin(page);
  await page.goto("/admin");
  await page.getByRole("link", { name: "Legal pages" }).click();
  await page.getByRole("link", { name: "Edit: Terms of service" }).click();

  const text = page.getByLabel("Page text");
  await expect(text).toHaveValue(/It is a starting point and not legal advice/);

  // The template itself cannot go out.
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not published" })).toBeVisible();
  await expect(text).toHaveValue(/It is a starting point and not legal advice/);
  await expectNotFound(visitor, "/terms");

  // A draft stays private.
  await text.fill("# House rules\n\nBe kind.\n\n## Scripts\n<script>window.hacked = 1</script>");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft saved" })).toBeVisible();
  await expect(text).toHaveValue(/^# House rules/);
  await expectNotFound(visitor, "/terms");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Published." })).toBeVisible();

  await visitor.goto("/terms");
  await expect(visitor.getByRole("heading", { level: 1, name: "House rules" })).toBeVisible();
  await expect(visitor.getByText("<script>window.hacked = 1</script>")).toBeVisible();
  expect(await visitor.evaluate(() => "hacked" in window)).toBe(false);
  expect(await (await visitor.request.get("/sitemap.xml")).text()).toContain("/terms</loc>");
  await visitor.goto("/sign-in");
  await expect(visitor.getByRole("link", { name: "Terms of service" })).toHaveAttribute(
    "href",
    "/terms",
  );
  await expect(visitor.getByRole("link", { name: "Refund policy" })).toHaveCount(0);

  await page.getByRole("link", { name: "Log", exact: true }).click();
  await expect(page.getByText("Legal page published · Terms of service").first()).toBeVisible();
});

test("a published privacy page takes the place of the built-in one", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/admin/legal/privacy");
  await page.getByLabel("Page text").fill("We keep little.\n\nAsk us anything.");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Published." })).toBeVisible();

  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
  await expect(page.getByText("We keep little.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Signing in with Google" })).toHaveCount(0);
});

test("the editor waits until it is ready, so nothing typed is lost", async ({ page }) => {
  await signInAsAdmin(page);
  // Holds the page's scripts back, like a slow phone: the text is on screen
  // before React takes over and would put the starting text back.
  let release = () => {};
  const scriptsHeld = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/_next\/static\/.+\.js(?:\?|$)/, async (route) => {
    await scriptsHeld;
    await route.continue();
  });
  await page.goto("/admin/legal/privacy", { waitUntil: "commit" });
  const text = page.getByLabel("Page text");
  await expect(text).toHaveValue(/^# Privacy policy/);
  await expect(text).not.toBeEditable();

  release();
  await expect(text).toBeEditable();
  await text.fill("We keep little.");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Published." })).toBeVisible();
});

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("the editor still answers Publish and Save draft", async ({ page }) => {
    // A press before the page is ready sends the form the same way. The
    // short limit catches a reply that never comes.
    test.setTimeout(30_000);
    await signInAsAdmin(page);
    await page.goto("/admin/legal/privacy");
    await expect(page.getByText("This is the template.")).toBeVisible();

    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Not published" })).toBeVisible();

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Draft saved" })).toBeVisible();
    await expect(page.getByText("This is the template.")).toHaveCount(0);
    await expect(page.getByLabel("Page text")).toHaveValue(/^# Privacy policy/);
  });
});

test("the legal pages editor fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAdmin(page);
  for (const path of ["/admin/legal", "/admin/legal/privacy"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
