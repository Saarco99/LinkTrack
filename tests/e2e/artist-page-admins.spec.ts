import { eq } from "drizzle-orm";
import { expect, test } from "@playwright/test";
import { confirmEmail, setPlatformAccess } from "./support/admin";
import { workspacePlanGrant } from "@/server/db/schema";
import { createArtistPage, withDatabase } from "./support/artist-page";
import { signInAsNewMember } from "./support/member";

// The second instance runs with ARTIST_PAGES=testers: admins try the pages on
// the live server before artists and search engines see them. The people on the
// list have their own spec, testers.spec.ts.

test("only the page of an admin is there, and no search engine may list it", async ({
  request,
}) => {
  const artist = await createArtistPage({ secondInstance: true });
  const admin = await createArtistPage({ secondInstance: true, admin: true });
  expect((await request.get(artist.path)).status()).toBe(404);

  const response = await request.get(admin.path);
  expect(response.status()).toBe(200);
  expect(response.headers()["x-robots-tag"]).toContain("noindex");
  expect(await response.text()).toContain('name="robots" content="noindex"');
});

test("an artist sees nothing of it in the app", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await expect(page.getByRole("link", { name: "Profile", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Artist page" })).toHaveCount(0);
  await page.goto("/settings/artist-page");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  const answer = await page.request.get("/api/artist-page/address?name=nova");
  expect(answer.status()).toBe(404);
});

test("an admin makes a page, and turns it on once the email address is confirmed", async ({
  page,
}) => {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(userId, { admin: true, twoFactor: false, secondInstance: true });
  await page.goto("/settings/artist-page");
  await page.getByRole("button", { name: "Make my page" }).click();
  await expect(page.getByText("First confirm the email address of your account.")).toBeVisible();
  const turnOn = page.getByRole("button", { name: "Turn on my page" });
  await expect(turnOn).toBeDisabled();

  await confirmEmail(userId, { secondInstance: true });
  await page.reload();
  await turnOn.click();
  await expect(page.getByRole("heading", { name: "Your page is on" })).toBeVisible();
});

// Plans are on here, and a new artist has Basic.
test("the name in the address comes with Pro, and stays when Pro ends", async ({ page }) => {
  const { userId, workspaceId } = await signInAsNewMember(page, {
    ownWorkspace: true,
    secondInstance: true,
    emailVerified: true,
    name: "Nova Lights",
  });
  await setPlatformAccess(userId, { admin: true, twoFactor: false, secondInstance: true });
  const openAddress = async () => {
    await page.goto("/settings/artist-page");
    await page.getByRole("tab", { name: "Address" }).click();
  };
  const field = page.getByLabel("The address of your page");
  const plansLink = page.getByRole("tabpanel").getByRole("link", { name: "See the plans" });
  const change = page.getByRole("button", { name: "Change address" });

  await page.goto("/settings/artist-page");
  await page.getByRole("button", { name: "Make my page" }).click();
  await page.getByRole("tab", { name: "Address" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByText(/\/@nova-lights-\d{4}$/)).toBeVisible();
  await expect(panel.getByText(/With Pro you choose the name yourself/)).toBeVisible();
  await expect(plansLink).toHaveAttribute("href", "/settings/plan");
  await expect(field).toHaveCount(0);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
      .toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`address-basic-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.screenshot({ path: test.info().outputPath("address-basic-1280.png") });

  await withDatabase(
    (db) => db.insert(workspacePlanGrant).values({ workspaceId, plan: "pro", note: "Tester" }),
    true,
  );
  await openAddress();
  const chosen = `nova.${Date.now().toString(36)}`;
  await field.fill(chosen);
  await expect(page.getByText("This one is free.")).toBeVisible();
  await change.click();
  await expect(page.getByText("Your page has its new address.")).toBeVisible();
  await page.getByRole("button", { name: "Turn on my page" }).click();
  await expect(page.getByRole("heading", { name: "Your page is on" })).toBeVisible();

  // Pro ends while the field is still open: the server says no.
  await field.fill(`${chosen}-2`);
  await expect(page.getByText("This one is free.")).toBeVisible();
  await withDatabase(
    (db) =>
      db
        .update(workspacePlanGrant)
        .set({ revokedAt: new Date() })
        .where(eq(workspacePlanGrant.workspaceId, workspaceId)),
    true,
  );
  await change.click();
  await expect(field).toHaveCount(0);
  await expect(plansLink).toBeVisible();
  await expect(panel.getByText(new RegExp(`/@${chosen}$`))).toBeVisible();
  expect((await page.request.get(`/@${chosen}`)).status()).toBe(200);
  expect((await page.request.get(`/@${chosen}-2`)).status()).toBe(404);

  // Only admins have pages here, so the plans do not promise it to artists yet.
  await page.goto("/plans");
  await expect(page.getByText("Links in your emails as buttons").first()).toBeVisible();
  await expect(page.getByText(/address of your artist page/)).toHaveCount(0);
});
