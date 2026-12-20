import { expect, test, type Page } from "@playwright/test";
import { deleteMessages, waitForMessage } from "../support/mailpit";
import { confirmEmail, emailOf, setPlatformAccess } from "./support/admin";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance, which has a mailer (Mailpit). The rules
// for real alerts are in server-alerts.test.ts and server-alerts.int.test.ts.

async function openHealth(page: Page): Promise<{ userId: string; email: string }> {
  const { userId } = await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await setPlatformAccess(userId, { admin: true, twoFactor: true, secondInstance: true });
  await page.goto("/admin/health");
  return { userId, email: await emailOf(userId, { secondInstance: true }) };
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });

test("an admin sends a test alert and turns alerts off and on", async ({ page }) => {
  const { userId, email } = await openHealth(page);
  const alerts = page.getByRole("region", { name: "Email me when something breaks" });
  await expect(alerts.getByText(`${email} is not confirmed`)).toBeVisible();
  await expect(alerts.getByRole("button")).toHaveCount(0);

  await confirmEmail(userId, { secondInstance: true });
  await page.reload();
  await expect(alerts.getByText("On", { exact: true })).toBeVisible();
  await expect(alerts.getByText(`They go to ${email}.`)).toBeVisible();

  await alerts.getByRole("button", { name: "Send me a test alert" }).click();
  await expect(alerts.getByRole("status")).toContainText(`Sent to ${email}`);
  const message = await waitForMessage(`to:"${email}"`);
  expect(message.headers.Subject).toEqual(["LinkTrack: this is a test alert"]);
  expect(message.text).toContain("Nothing is wrong");
  await deleteMessages([message.id]);
  await shot(page, "health-desktop");

  await alerts.getByRole("button", { name: "Turn off" }).click();
  await expect(alerts.getByText("Off", { exact: true })).toBeVisible();
  await page.reload();
  await expect(alerts.getByText("Off", { exact: true })).toBeVisible();
  await alerts.getByRole("button", { name: "Turn on" }).click();
  await expect(alerts.getByText("On", { exact: true })).toBeVisible();

  // The test button does not flood anyone, not even its own admin.
  for (let i = 0; i < 4; i += 1) {
    const button = alerts.getByRole("button", { name: "Send me a test alert" });
    const answered = page.waitForResponse((response) => response.request().method() === "POST");
    await button.click();
    await answered;
    await expect(button).toBeEnabled();
  }
  await alerts.getByRole("button", { name: "Send me a test alert" }).click();
  await expect(alerts.getByRole("alert")).toContainText("Try again in an hour");
});

test("the health screen fits a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { userId } = await openHealth(page);
  await confirmEmail(userId, { secondInstance: true });
  await page.reload();
  await expect(page.getByRole("button", { name: "Send me a test alert" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "health-phone");
});
