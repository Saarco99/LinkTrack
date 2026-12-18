import { expect, test } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(!canReachDatabase, "needs the e2e database");

// These members are written to the database without a password, exactly like
// someone who signed up with Google.
test("an artist who signed up with Google creates a password, then turns on two-factor", async ({
  page,
}) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.goto("/settings/security");
  await expect(page.getByRole("heading", { name: "Create a password first" })).toBeVisible();
  await expect(page.getByLabel("Confirm your password")).toHaveCount(0);

  await page.getByLabel("New password", { exact: true }).fill("correct horse battery staple");
  await page.getByLabel("Repeat the new password").fill("something else entirely");
  await page.getByRole("button", { name: "Create password" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "The two passwords are not the same." }),
  ).toBeVisible();

  await page.getByLabel("New password", { exact: true }).fill("correct horse battery staple");
  await page.getByLabel("Repeat the new password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create password" }).click();

  await page.getByLabel("Confirm your password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Set up two-factor authentication" }).click();
  const secret = (await page.getByTestId("totp-setup-key").textContent())?.trim() ?? "";
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  await page.getByLabel("Enter the 6-digit code to finish").fill(totp.generate());
  await page.getByRole("button", { name: "Turn on two-factor authentication" }).click();
  await expect(page.getByText("Two-factor authentication is on.")).toBeVisible();
});
