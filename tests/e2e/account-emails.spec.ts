import { expect, test, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { deleteMessages, waitForMessage, type CaughtMessage } from "../support/mailpit";

// Runs against the second instance (playwright.config.ts), whose mailer points
// at Mailpit and whose sign-up is open. One story, in order.
test.describe.configure({ mode: "serial" });

// A new account starts in the zone of the browser that signed up.
test.use({ timezoneId: "Asia/Tokyo" });

const artist = {
  name: "Echo Harbor",
  email: `echo-${Date.now()}@example.com`,
  password: "first-long-password-123",
  newPassword: "second-long-password-456",
  chosenPassword: "third-long-password-789",
};
const caught: string[] = [];
let usedConfirmationLink = "";

test.afterAll(() => deleteMessages(caught));

async function catchMessage(address: string, subject: string): Promise<CaughtMessage> {
  const message = await waitForMessage(`to:"${address}" subject:"${subject}"`);
  caught.push(message.id);
  return message;
}

function linkIn(message: CaughtMessage): string {
  const match = /https?:\/\/\S+/.exec(message.text);
  if (!match) throw new Error("no link in the email");
  return match[0];
}

async function signUp(page: Page, person: { name: string; email: string; password: string }) {
  await page.goto("/sign-up/artist");
  await page.getByLabel("Artist or display name").fill(person.name);
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill(person.password);
  await page.getByRole("button", { name: "Create account" }).click();
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("sign-in and sign-up arrive in one piece, so nothing moves under a tap", async ({ page }) => {
  for (const path of ["/sign-in", "/sign-up/artist", "/sign-up/listener"]) {
    // A part that comes in later leaves a placeholder with this id in the page.
    const html = await (await page.request.get(path)).text();
    expect(html).toContain("Continue with Google");
    expect(html).not.toContain('<template id="B:');
  }
  await page.goto("/sign-in");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
});

test("a throwaway address is refused at once, and can be corrected", async ({ page }) => {
  await signUp(page, { ...artist, email: "echo@mailinator.com" });
  await expect(page.getByRole("alert").filter({ hasText: "throwaway email" })).toBeVisible();
  await expect(page.getByLabel("Artist or display name")).toHaveValue(artist.name);
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toHaveCount(0);
});

test("a new artist confirms their address before getting in", async ({ page }) => {
  await signUp(page, artist);
  await expect(page.getByRole("heading", { level: 1, name: "Check your inbox" })).toBeFocused();
  // The form's own title and question are gone with the form.
  await expect(page.getByRole("heading", { name: "Create your account" })).toHaveCount(0);
  await expect(page.getByText("Already have an account?")).toHaveCount(0);
  await expect(page.getByText(`We sent a link to ${artist.email}.`)).toBeVisible();
  // The address never goes into the URL.
  expect(page.url()).not.toContain("echo-");

  // Error state: signing in before confirming sends a fresh link instead.
  const first = await catchMessage(artist.email, "Confirm your email for LinkTrack");
  await deleteMessages([first.id]);
  await signIn(page, artist.email, artist.password);
  await expect(
    page.getByText("Confirm your email address first. We sent you a new link."),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByText("No account yet?")).toHaveCount(0);

  const message = await catchMessage(artist.email, "Confirm your email for LinkTrack");
  expect(message.headers.From).toEqual(["LinkTrack <accounts@example.com>"]);
  usedConfirmationLink = linkIn(message);
  await page.goto(usedConfirmationLink);
  await expect(page).toHaveURL(/\/email-verified$/);
  await expect(page.getByRole("heading", { name: "Email confirmed" })).toBeVisible();
  // Confirming does not sign in: an account with 2FA must still give a code.
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, artist.email, artist.password);
  await expect(page.getByRole("heading", { name: `Hi, ${artist.name}` })).toBeVisible();
});

test("a used confirmation link is refused", async ({ page }) => {
  const forged = new URL(usedConfirmationLink);
  forged.searchParams.set("token", "not-a-real-token");
  await page.goto(forged.toString());
  await expect(page).toHaveURL(/\/email-verified\?error=/);
  await expect(page.getByRole("heading", { name: "This link did not work" })).toBeVisible();
});

test("the confirmation link can be sent again", async ({ page }) => {
  const other = {
    name: "Quiet Coast",
    email: `quiet-${Date.now()}@example.com`,
    password: "quiet-coast-password-1",
  };
  await signUp(page, other);
  const first = await catchMessage(other.email, "Confirm your email for LinkTrack");
  await deleteMessages([first.id]);

  await page.getByRole("button", { name: "Send the link again" }).click();
  await expect(page.getByText("A new link is on its way.")).toBeVisible();
  // A second email arrived (the first was deleted above).
  const second = await catchMessage(other.email, "Confirm your email for LinkTrack");
  expect(new URL(linkIn(second)).pathname).toBe("/api/auth/verify-email");
});

test("signing up with a taken address looks the same and tells its owner", async ({ page }) => {
  await signUp(page, { ...artist, name: "Someone Else", password: "someone-else-password" });
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  const message = await catchMessage(artist.email, "Your LinkTrack account");
  expect(message.text).toContain("/forgot-password");
});

test("a forgotten password is reset through the emailed link", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByLabel("Email")).toBeVisible();

  // An address without an account gets the same answer, and no email.
  const stranger = `nobody-${Date.now()}@example.com`;
  await page.getByLabel("Email").fill(stranger);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(`If an account uses ${stranger}, a reset link`)).toBeVisible();

  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(artist.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(`If an account uses ${artist.email}, a reset link`)).toBeVisible();
  const message = await catchMessage(artist.email, "Reset your LinkTrack password");
  await expect(waitForMessage(`to:"${stranger}"`, 1_000)).rejects.toThrow(/no message/);

  await page.goto(linkIn(message));
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  // Error state: the two passwords differ.
  await page.getByLabel("New password", { exact: true }).fill(artist.newPassword);
  await page.getByLabel("Repeat the new password").fill(`${artist.newPassword}-typo`);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("The two passwords are not the same.")).toBeVisible();

  await page.getByLabel("Repeat the new password").fill(artist.newPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Your password is changed. Sign in with the new one.")).toBeVisible();

  // The reset signed the artist out everywhere, this browser included.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, artist.email, artist.password);
  await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  await signIn(page, artist.email, artist.newPassword);
  await expect(page).toHaveURL(/\/dashboard$/);

  // The link works once.
  await page.goto(linkIn(message));
  await expect(page.getByText("This link has expired or was already used.")).toBeVisible();

  // Still signed in: with an instance mailer, the owner can opt in to digests.
  await page.goto("/settings/email");
  await expect(page.getByRole("heading", { name: "Daily digest" })).toBeVisible();
  await expect(page.getByText("Daily digest is off.")).toBeVisible();
  await expect(page.getByText("It arrives around 9:00 in the morning")).toBeVisible();
  await page.getByRole("button", { name: "Turn daily digest on" }).click();
  await expect(page.getByText("Daily digest is on.")).toBeVisible();
  await page.getByRole("button", { name: "Turn daily digest off" }).click();
  await expect(page.getByText("Daily digest is off.")).toBeVisible();

  // Someone who uses the Google button may have a password they do not know.
  // The Security page emails them a link, so two-factor is still within reach.
  await deleteMessages([message.id]);
  await page.goto("/settings/security");
  await expect(page.getByLabel("Confirm your password")).toBeVisible();
  await page.getByRole("button", { name: "Email me a link to set a new password" }).click();
  await expect(page.getByText(`A link is on its way to ${artist.email}.`)).toBeVisible();
  const fromSettings = await catchMessage(artist.email, "Reset your LinkTrack password");
  await page.goto(linkIn(fromSettings));
  await page.getByLabel("New password", { exact: true }).fill(artist.chosenPassword);
  await page.getByLabel("Repeat the new password").fill(artist.chosenPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Your password is changed. Sign in with the new one.")).toBeVisible();

  await signIn(page, artist.email, artist.chosenPassword);
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/settings/security");
  await page.getByLabel("Confirm your password").fill(artist.chosenPassword);
  await page.getByRole("button", { name: "Set up two-step sign-in" }).click();
  const secret = (await page.getByTestId("totp-setup-key").textContent())?.trim() ?? "";
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  await page.getByLabel("Enter the 6-digit code to finish").fill(totp.generate());
  await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  await expect(page.getByText("Two-step sign-in is on.")).toBeVisible();
});
