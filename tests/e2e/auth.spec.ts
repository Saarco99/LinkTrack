import { expect, test, type Page, type Route } from "@playwright/test";
import * as OTPAuth from "otpauth";

// One story, in order: the first artist signs up, the instance closes, 2FA is
// turned on, and every later sign-in needs a second factor.
test.describe.configure({ mode: "serial" });

// The first account's workspace is the one other specs share: its time zone
// comes from this browser and must not depend on the computer running the suite.
test.use({ timezoneId: "UTC" });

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
  await expect(page.getByRole("heading", { name: "Send your first track" })).toBeVisible();
});

test("sign-up is closed once the instance has an owner", async ({ page }) => {
  await page.goto("/sign-up");
  // Said before anyone fills in the form, which is not shown.
  await expect(page.getByText(/Sign-up is closed on this site/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  await expect(page.getByLabel("Password")).toHaveCount(0);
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
  await expect(page.getByText(/This site cannot send email/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send reset link" })).toHaveCount(0);
});

test("a wrong password is refused", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(artist.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(alertWith(page, "Email or password is incorrect.")).toBeVisible();
});

test("a sign-in pressed before the page is ready waits for it and keeps the password private", async ({
  page,
}) => {
  // Hold the page's scripts until after the press, so React is not running yet.
  const held: Route[] = [];
  let holding = true;
  await page.route("**/_next/static/**/*.js", (route) =>
    holding ? void held.push(route) : route.continue(),
  );
  // Answered here: one more real sign-in would pass the per-minute limit the
  // tests below need.
  const sent: string[] = [];
  await page.route("**/api/auth/sign-in/email", (route) => {
    sent.push(route.request().postData() ?? "");
    return route.fulfill({
      status: 401,
      json: { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" },
    });
  });
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email").fill(artist.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  expect(held.length).toBeGreaterThan(0);
  expect(page.url()).not.toContain("password");

  holding = false;
  await Promise.all(held.map((route) => route.continue()));
  await expect(alertWith(page, "Email or password is incorrect.")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain(artist.email);
  expect(page.url()).toMatch(/\/sign-in$/);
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
  await expect(page.getByRole("heading", { name: `Hi, ${artist.name}` })).toBeVisible();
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
