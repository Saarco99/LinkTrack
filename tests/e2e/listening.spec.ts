import { expect, test, type Page } from "@playwright/test";
import { readListenLink, seedListenLink } from "./support/listening";
import { canReachDatabase } from "./support/member";

test.skip(
  !canReachDatabase || (!!process.env.E2E_EXTERNAL_BASE_URL && !process.env.E2E_ENCRYPTION_KEY),
  "set E2E_DATABASE_URL and E2E_ENCRYPTION_KEY to the external instance's database and key",
);

/** Every CSP violation the browser reports while the page is open. */
function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Content-Security-Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  return violations;
}

test("a recipient opens their link and sends feedback", async ({ page }) => {
  const { token, linkId } = await seedListenLink();
  const violations = watchCsp(page);

  const response = await page.goto(`/l/${token}`);
  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");

  await expect(page.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  await expect(page.getByText("Hi Avery, this track was sent to you personally.")).toBeVisible();
  await expect(
    page.getByRole("slider", { name: "Position in Night Drive (Extended Mix)" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Jump to the best moment (2:15)" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Privacy notice" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Do not contact me again" })).toHaveAttribute(
    "href",
    `/l/${token}/opt-out`,
  );
  // Only the first name: no surname, email or stored link in the source.
  // The seeded values are matched exactly because the serialized messages
  // mention Dropbox and rlkey in their help text.
  const html = await page.content();
  expect(html).not.toMatch(/Quinn|avery-[0-9a-f-]+@example\.com|e2e-secret-rlkey|scl\/fi\/e2e/);

  // The page view beacon, not the GET, starts the session.
  await expect.poll(async () => (await readListenLink(linkId)).link?.sessions).toBe(1);

  // One tap answers "Will you play it?" on its own.
  await page.getByRole("button", { name: "I'll play it" }).click();
  await expect(page.getByText("Thanks, the artist will see your answer.")).toBeVisible();
  await expect(page.getByRole("button", { name: "I'll play it" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect.poll(async () => (await readListenLink(linkId)).feedback?.will_play).toBe("yes");

  // Error state: an empty form is refused.
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText("Add a rating or a comment before sending.")).toBeVisible();

  await page.locator('label[for="rating-4"]').click();
  await page.getByLabel("Comment").fill("Great groove, playing it this weekend.");
  await page.getByRole("button", { name: "Send feedback" }).click();
  await expect(page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Update feedback" })).toBeVisible();
  await expect(page.getByLabel("Comment")).toHaveValue("Great groove, playing it this weekend.");
  expect((await readListenLink(linkId)).feedback).toEqual({ rating: 4, will_play: "yes" });

  // Editing replaces the answer.
  await page.locator('label[for="rating-5"]').click();
  await page.getByRole("button", { name: "Update feedback" }).click();
  await expect(page.getByText("Thank you. Your feedback was saved.")).toBeVisible();
  await expect.poll(async () => (await readListenLink(linkId)).feedback?.rating).toBe(5);

  await page.getByRole("link", { name: "Privacy notice" }).click();
  await expect(page.getByRole("heading", { name: "Privacy notice" })).toBeVisible();

  expect(violations).toEqual([]);
});

test("revoked and unknown links look exactly the same", async ({ page }) => {
  const revoked = await seedListenLink("revoked");
  await page.goto(`/l/${revoked.token}`);
  await expect(page.getByRole("heading", { name: "This link is not available" })).toBeVisible();
  const revokedText = await page.locator("main").innerText();

  await page.goto("/l/AAAAAAAAAAAAAAAAAAAAAA");
  await expect(page.getByRole("heading", { name: "This link is not available" })).toBeVisible();
  expect(await page.locator("main").innerText()).toBe(revokedText);

  await page.goto("/l/not-even-a-token");
  expect(await page.locator("main").innerText()).toBe(revokedText);
  expect((await readListenLink(revoked.linkId)).link?.sessions).toBe(0);
});
