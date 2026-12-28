import { expect, test } from "@playwright/test";
import { seedCampaignReport, seedReportFeedback } from "./support/campaign-report";
import { disclosure, openDisclosure } from "./support/disclosure";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

test("a play is logged from feedback, edited, deleted, and shown on a shared report", async ({
  page,
  browser,
  baseURL,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { trackId } = await seedCampaignReport(workspaceId);
  await seedReportFeedback(workspaceId);
  await page.goto(`/tracks/${trackId}`);
  const log = page.getByRole("region", { name: "Where it was played" });

  // It is folded, and its row says who said they'll play it.
  await expect(log.getByText("2 people said they’ll play it")).toBeVisible();
  await openDisclosure(page, "Where it was played");

  // Nobody picked and no name: the form says what is missing.
  await log.getByRole("button", { name: "Add to the list" }).click();
  await expect(log.getByText("Pick a contact or type a name.")).toBeVisible();

  // "I'll play it" becomes an entry with the person filled in.
  await log.getByRole("link", { name: "Add a play by Mara Example" }).click();
  await expect(log.getByLabel("Who played it")).toHaveValue(/.+/);
  await log.getByLabel("Name of the show, mix, chart or playlist").fill("Late Night Sessions");
  await log.getByLabel("Date").fill("2026-12-12");
  // A private audio link would end up on the shared report: refused.
  await log.getByLabel("Link to it").fill("https://soundcloud.com/nova/night-drive/s-SeCrEt42");
  await log.getByRole("button", { name: "Add to the list" }).click();
  await expect(log.getByText(/This looks like a private or short link/)).toBeVisible();
  await log.getByLabel("Link to it").fill("https://radio.example.com/late");
  await log.getByRole("button", { name: "Add to the list" }).click();
  await expect(log.getByText("Saved.")).toBeVisible();
  await expect(log.getByRole("link", { name: "Add a play by Mara Example" })).toHaveCount(0);

  // Ines did not agree to be named, and her link would give her away.
  await log.getByRole("link", { name: "Add a play by Ines Example" }).click();
  await expect(log.getByRole("link", { name: "Cancel" })).toBeVisible();
  await log.getByLabel("Where", { exact: true }).selectOption({ label: "Chart" });
  await log.getByLabel("Date").fill("2026-12-10");
  await log.getByLabel("Link to it").fill("https://soundcloud.com/ines-handle/mix");
  await log.getByRole("button", { name: "Add to the list" }).click();
  await expect(log.getByRole("listitem").filter({ hasText: "Chart" })).toBeVisible();

  await log.getByRole("link", { name: /^Edit the play by Ines Example/ }).click();
  await expect(log.getByRole("heading", { name: "Edit this play" })).toBeVisible();
  await log.getByLabel("Where", { exact: true }).selectOption({ label: "DJ set or mix" });
  await log.getByRole("button", { name: "Save changes" }).click();
  await expect(log.getByRole("listitem").filter({ hasText: "DJ set or mix" })).toBeVisible();

  // A typed name, then deleted again.
  await log.getByLabel("Name", { exact: true }).fill("Typed Example");
  await log.getByRole("button", { name: "Add to the list" }).click();
  await log.getByRole("button", { name: /^Delete the play by Typed Example/ }).click();
  await expect(log.getByText("Typed Example")).toHaveCount(0);

  const reports = page.getByRole("region", { name: "Share a report" });
  await openDisclosure(page, "Share a report");
  await reports.getByLabel("Who is it for?").fill("Example Records");
  await reports.getByRole("button", { name: "Make a link" }).click();
  const url = await reports.getByLabel("Your new report link").inputValue();
  expect(url).toMatch(/\/r\/[A-Za-z0-9_-]{22}$/);
  const path = new URL(url).pathname;

  // A stranger without a session, on a phone.
  const visitor = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const shared = await visitor.newPage();
  const violations: string[] = [];
  shared.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) violations.push(message.text());
  });
  const foreign: string[] = [];
  shared.on("request", (request) => {
    if (new URL(request.url()).origin !== new URL(baseURL ?? url).origin) {
      foreign.push(request.url());
    }
  });
  const response = await shared.goto(path);
  const headers = response?.headers() ?? {};
  expect(headers["x-robots-tag"]).toContain("noindex");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");

  await expect(shared.getByRole("heading", { level: 1 })).toContainText("Night Drive");
  const stat = (name: string) => shared.getByRole("definition").filter({ hasText: name });
  await expect(stat("2 people")).toHaveCount(2);
  await expect(stat("1 person")).toHaveCount(2);
  await expect(shared.getByText("4 / 5")).toBeVisible();
  await expect(shared.getByText("Opened my Saturday set with it.")).toBeVisible();
  await expect(shared.getByText("Did it work in your set?")).toBeVisible();
  await expect(shared.getByText("Played by DJ Mara")).toBeVisible();
  await expect(shared.getByText("1 more person gave feedback in private.")).toBeVisible();
  const source = await shared.content();
  for (const hidden of ["Ines", "ines-handle", "Mara Example", "between us", "Dub Mix"]) {
    expect(source).not.toContain(hidden);
  }
  // The seeded contacts' addresses; the app's own texts hold a sample one.
  expect(source).not.toMatch(/(?:mara|ines)-[0-9a-f-]+@example\.com/);
  const overflow = await shared.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await shared.emulateMedia({ media: "print" });
  await expect(shared.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();

  // Turned off, the link answers like one that never existed.
  await reports.getByRole("button", { name: "Turn off Example Records" }).click();
  await expect(reports.getByText("No report links yet.")).toBeVisible();
  const revoked = await shared.goto(path);
  await expect(shared.getByRole("heading", { name: "This report is not available" })).toBeVisible();
  const unknown = await shared.goto("/r/AAAAAAAAAAAAAAAAAAAAAA");
  await expect(shared.getByRole("heading", { name: "This report is not available" })).toBeVisible();
  expect(revoked?.status()).toBe(unknown?.status());
  expect(violations).toEqual([]);
  expect(foreign).toEqual([]);
  await visitor.close();
});

test("before the page's scripts load, a folded form still shows its answer", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { trackId } = await seedCampaignReport(workspaceId);
  // A slow phone: the browser sends the form by itself and draws the page anew.
  await page.route(/\/_next\/static\/.+\.js(?:\?|$)/, (route) => route.abort());
  const path = `/tracks/${trackId}`;

  await page.goto(path);
  await expect(disclosure(page, "Share a report")).not.toHaveAttribute("open");
  await openDisclosure(page, "Share a report");
  await page.getByRole("button", { name: "Make a link" }).click();
  // Shown only this once.
  await expect(page.getByLabel("Your new report link")).toBeVisible();

  await page.goto(path);
  await openDisclosure(page, "Where it was played");
  await page.getByRole("button", { name: "Add to the list" }).click();
  await expect(page.getByText("Pick a contact or type a name.")).toBeVisible();

  await page.goto(path);
  const details = await openDisclosure(page, "Details");
  await details.getByLabel("Title", { exact: true }).fill("");
  await details.getByRole("button", { name: "Save changes" }).click();
  await expect(details.getByText("This field is required.")).toBeVisible();
});
