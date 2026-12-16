import { expect, test } from "@playwright/test";
import {
  deleteMessages,
  MAILPIT_SMTP_HOST,
  MAILPIT_SMTP_PORT,
  waitForMessage,
} from "../support/mailpit";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Mailpit accepts any login. The password must still never reach the browser.
const SMTP_PASSWORD = "e2e-mailpit-password-7731";
const caught: string[] = [];

test.afterAll(() => deleteMessages(caught));

test("an artist connects an email account and sends a test email", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true });
  await page.getByRole("link", { name: "Email", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Email account" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Daily digest" })).toBeVisible();
  await expect(page.getByText("Daily digest is off.")).toBeVisible();
  await page.getByRole("button", { name: "Turn daily digest on" }).click();
  await expect(page.getByText("Daily digest is on.")).toBeVisible();
  await page.getByRole("button", { name: "Turn daily digest off" }).click();
  await expect(page.getByText("Daily digest is off.")).toBeVisible();
  // Nothing to check before an account is saved.
  await expect(page.getByRole("button", { name: "Test connection" })).toHaveCount(0);

  // The simple setup: the provider follows the address, and Outlook is explained.
  const address = page.getByLabel("Your email address");
  await address.fill("nova@hotmail.com");
  await expect(
    page.getByText(/Outlook and Hotmail addresses can't be connected yet/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect email" })).toBeDisabled();
  await address.fill("nova@gmail.com");
  await expect(page.getByRole("radio", { name: "Gmail" })).toBeChecked();
  await expect(page.getByRole("link", { name: "Open Google's app password page" })).toHaveAttribute(
    "href",
    "https://myaccount.google.com/apppasswords",
  );
  // Error state: no app password, so nothing is saved.
  await page.getByRole("button", { name: "Connect email" }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Test connection" })).toHaveCount(0);

  // Mailpit is no provider: the full settings are behind the advanced link.
  await page.getByRole("link", { name: "Use other email settings (advanced)" }).click();

  // Error state: the server refuses a URL as host and keeps what was typed.
  await page.getByLabel("From name").fill("Nova Lights");
  await page.getByLabel("From address").fill("nova@example.com");
  await page.getByLabel("SMTP server").fill("smtp://mail.example.com");
  await page.getByRole("button", { name: "Save email account" }).click();
  await expect(
    page.getByText("Enter a server name, like smtp.example.com, without https:// or a port."),
  ).toBeVisible();
  await expect(page.getByText("This field is required.").first()).toBeVisible();
  await expect(page.getByLabel("From name")).toHaveValue("Nova Lights");

  await page.getByLabel("SMTP server").fill(MAILPIT_SMTP_HOST);
  await page.getByLabel("SMTP port").fill(String(MAILPIT_SMTP_PORT));
  await page.getByLabel("SMTP security").selectOption("none");
  await expect(page.getByText(/Without encryption, your password/)).toBeVisible();
  await page.getByLabel("SMTP username").fill("nova@example.com");
  await page.getByLabel("SMTP password").fill(SMTP_PASSWORD);
  await page.getByRole("button", { name: "Save email account" }).click();

  // Saved: the page shows the account as a card with the checks.
  await expect(page.getByRole("heading", { name: "Saved, not tested yet" })).toBeVisible();
  await expect(page.getByText("Promos go out as Nova Lights (nova@example.com)")).toBeVisible();
  await expect(page.getByText(`Sent through ${MAILPIT_SMTP_HOST}.`)).toBeVisible();
  expect(await page.content()).not.toContain(SMTP_PASSWORD);

  // Changing the settings opens the full form again, without the password.
  await page.getByRole("link", { name: "Change email settings" }).click();
  await expect(page.getByLabel("SMTP server")).toHaveValue(MAILPIT_SMTP_HOST);
  await expect(page.getByLabel("SMTP password")).toHaveValue("");
  await expect(page.getByText("Saved. Leave blank to keep it.")).toBeVisible();
  expect(await page.content()).not.toContain(SMTP_PASSWORD);
  await page.getByRole("link", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByText("Connected and logged in.")).toBeVisible();
  await expect(
    page.getByText("Replies (IMAP): not set up. You log replies by hand."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connected", exact: true })).toBeVisible();

  const hint = await page.getByText(/Goes to your own address/).textContent();
  const ownAddress = /member-[0-9a-f-]+@example\.com/.exec(hint ?? "")?.[0];
  expect(ownAddress).toBeDefined();

  await page.getByRole("button", { name: "Send a test email" }).click();
  await expect(page.getByText(`Test email sent to ${ownAddress}.`, { exact: false })).toBeVisible();
  const message = await waitForMessage(`to:"${ownAddress}"`);
  caught.push(message.id);
  expect(message.headers.From).toEqual(["Nova Lights <nova@example.com>"]);
  expect(message.headers.Subject).toEqual(["LinkTrack test email"]);
  expect(message.headers["Content-Type"]?.[0]).toMatch(/^text\/plain/);
  expect(message.text).toContain(`It was sent through ${MAILPIT_SMTP_HOST} as Nova Lights`);

  // Error state: a second test email right away waits.
  await page.getByRole("button", { name: "Send a test email" }).click();
  await expect(page.getByText(/A test email just went out/)).toBeVisible();
});
