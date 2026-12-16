import { expect, test, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";

// One story, in order: the first artist signs up, the instance closes, 2FA is
// turned on, and every later sign-in needs a second factor.
test.describe.configure({ mode: "serial" });

const artist = {
  name: "Nova Lights",
  email: "nova.lights@example.com",
  password: "correct-horse-battery-staple",
};

let totp: OTPAuth.TOTP;
let backupCode: string;

// Next.js renders its own empty role="alert" route announcer, so match by text.
function alertWith(page: Page, text: string | RegExp) {
  return page.getByRole("alert").filter({ hasText: text });
}

function freshCode(): string {
  return totp.generate();
}

async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(artist.email);
  await page.getByLabel("Password").fill(artist.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("signed-out visitors are sent to sign-in", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("the first visitor signs up and owns the workspace", async ({ page }) => {
  await page.goto("/sign-up");
  await page.getByLabel("Artist or display name").fill(artist.name);
  await page.getByLabel("Email").fill(artist.email);
  await page.getByLabel("Password").fill(artist.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: `Hi, ${artist.name}` })).toBeVisible();
  // The setup checklist starts the new artist off, two-factor sign-in included.
  await expect(page.getByRole("heading", { name: "Get set up" })).toBeVisible();
  await expect(
    page.getByText("Protect your account with two-factor sign-in (to do)"),
  ).toBeVisible();
});

test("sign-up is closed once the instance has an owner", async ({ page }) => {
  await page.goto("/sign-up");
  await page.getByLabel("Artist or display name").fill("Second Person");
  await page.getByLabel("Email").fill("second@example.com");
  await page.getByLabel("Password").fill("another-long-password");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(alertWith(page, /Sign-up is closed on this instance/)).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up$/);
});

test("without a mailer, accounts need no confirmation and reset by email is off", async ({
  page,
}) => {
  // This instance has no SYSTEM_SMTP_HOST: the owner above got straight in.
  await page.goto("/sign-in");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveCount(0);

  await page.goto("/forgot-password");
  await expect(page.getByText(/This instance cannot send email/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send reset link" })).toHaveCount(0);
});

test("a wrong password is refused", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(artist.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(alertWith(page, "Email or password is incorrect.")).toBeVisible();
});

test("the artist turns on two-factor authentication", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("link", { name: "Security", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Two-factor authentication: Off" })).toBeVisible();
  await page.getByLabel("Confirm your password").fill(artist.password);
  await page.getByRole("button", { name: "Set up two-factor authentication" }).click();

  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  const setupKey = (await page.getByTestId("totp-setup-key").textContent())?.trim() ?? "";
  expect(setupKey).toMatch(/^[A-Z2-7]+=*$/);
  totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setupKey), digits: 6, period: 30 });

  const codes = await page.getByTestId("backup-codes").getByRole("listitem").allTextContents();
  expect(codes.length).toBeGreaterThan(0);
  backupCode = codes[0]!.trim();

  await page.getByLabel("Enter the 6-digit code to finish").fill(freshCode());
  await page.getByRole("button", { name: "Turn on two-factor authentication" }).click();

  await expect(page.getByRole("status")).toHaveText("Two-factor authentication is on.");
  await expect(page.getByRole("heading", { name: "Two-factor authentication: On" })).toBeVisible();
});

test("sign-in asks for an authenticator code and rejects a wrong one", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/two-factor$/);

  await page.getByLabel("Authentication code").fill("000000");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(alertWith(page, "That code is not valid. Try again.")).toBeVisible();

  await page.getByLabel("Authentication code").fill(freshCode());
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText("Protect your account with two-factor sign-in (done)")).toBeVisible();
});

test("a backup code signs in once", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/two-factor$/);
  await page.getByRole("button", { name: "Use a backup code instead" }).click();
  await page.getByLabel("Backup code").fill(backupCode);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await signIn(page);
  await page.getByRole("button", { name: "Use a backup code instead" }).click();
  await page.getByLabel("Backup code").fill(backupCode);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(alertWith(page, "That code is not valid. Try again.")).toBeVisible();
});
