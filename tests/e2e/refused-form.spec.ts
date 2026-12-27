import { expect, test, type Locator } from "@playwright/test";
import { signInAsNewMember } from "./support/member";

// On a phone the button is far below the field that is wrong.
test.use({ viewport: { width: 390, height: 844 } });

/** In view, and not under the header at the top or the tabs at the bottom. */
async function expectClear(place: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const box = await place.boundingBox();
      return box !== null && box.y > 64 && box.y + box.height < 844 - 80;
    })
    .toBe(true);
}

test("a refused form moves to the first field that is wrong", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });

  await page.goto("/contacts/new");
  await page.getByLabel("Name", { exact: true }).fill("Maya Stone");
  await page.getByLabel("Email", { exact: true }).fill("not an address");
  await page.getByRole("button", { name: "Create contact" }).click();
  const email = page.getByLabel("Email", { exact: true });
  await expect(email).toBeFocused();
  await expect(email).toHaveValue("not an address");
  await expectClear(email);
  await expectClear(page.locator("#email-error"));

  await page.goto("/tracks/new");
  const bpm = page.getByLabel("BPM", { exact: true });
  await expect(page.getByText("A whole number from 40 to 250.")).toBeVisible();
  await page.getByRole("button", { name: "Create track" }).click();
  const title = page.getByLabel("Title", { exact: true });
  await expect(title).toBeFocused();
  await expectClear(title);

  // Nothing typed is dropped: the reason comes instead.
  await title.fill("Night Drive");
  await bpm.fill("fast");
  await page.getByRole("button", { name: "Create track" }).click();
  await expect(bpm).toBeFocused();
  await expect(bpm).toHaveValue("fast");
  await expectClear(page.locator("#bpm-error"));
});

test("connecting email says that a provider is needed", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/settings/email");
  await expect(page.getByText("Pick who your email is with first.")).toBeVisible();
  await page.getByRole("button", { name: "Connect email" }).click();
  await expect(page.getByRole("radio", { name: "Gmail" })).toBeFocused();
});
