import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { startFakeGoogle, type FakeGoogle } from "../support/fake-google";
import { E2E_FAKE_GOOGLE_PORT } from "./config";
import { signInAsNewMember } from "./support/member";

// Runs against the second instance, which has Connect Gmail on and sends
// every Google request to this fake Google. No test ever reaches Google.
// Fictional people and example.com addresses only (CLAUDE.md §9).

let google: FakeGoogle;

test.beforeAll(async () => {
  google = await startFakeGoogle(E2E_FAKE_GOOGLE_PORT);
});
test.afterAll(() => google.close());

function shot(page: Page, name: string) {
  return page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
}

async function connectGmail(page: Page, address: string) {
  google.options.email = address;
  await page.goto("/settings/email");
  await page.getByLabel("Your name").fill("Nova Lights");
  await page.getByRole("button", { name: "Connect Gmail", exact: true }).click();
  await expect(page.getByText("Gmail is connected.")).toBeVisible();
}

test("an artist connects Gmail with one button, tests it and disconnects", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await page.goto("/settings/email");
  await expect(page.getByRole("heading", { name: "Connect Gmail" })).toBeVisible();
  await expect(page.getByText("Recommended")).toBeVisible();
  await expect(page.getByText("It can't read your email.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Other ways to connect/ })).toBeVisible();
  await shot(page, "1-connect-phone");

  const address = `nova-${randomUUID()}@example.com`;
  await connectGmail(page, address);
  expect(google.lastConsent?.get("scope")).toBe(
    "openid email https://www.googleapis.com/auth/gmail.send",
  );
  await expect(page.getByRole("heading", { name: "Connected" })).toBeVisible();
  await expect(page.getByText(`Promos go out as Nova Lights (${address})`)).toBeVisible();
  await expect(page.getByText(/Sent through your Gmail, connected with Google\./)).toBeVisible();
  await expect(page.getByText(/mark replies by hand/)).toBeVisible();
  // A connected Gmail has no server login to test; the test email is the check.
  await expect(page.getByRole("button", { name: "Test connection" })).toHaveCount(0);
  await shot(page, "2-connected-phone");

  const before = google.sent.length;
  await page.getByRole("button", { name: "Send a test email" }).click();
  await expect(page.getByText(/^Test email sent to /)).toBeVisible();
  expect(google.sent).toHaveLength(before + 1);
  expect(google.sent.at(-1)?.raw).toContain("Subject: LinkTrack test email");
  expect(google.sent.at(-1)?.raw).toContain(`From: Nova Lights <${address}>`);

  await page.getByLabel("App password").fill("abcd efgh ijkl mnop");
  await page.getByRole("button", { name: "Look for replies" }).click();
  await expect(page.getByText(/With Connect Gmail it can still miss them/)).toBeVisible();
  await expect(page.getByText(/LinkTrack looks for replies in your inbox\./)).toBeVisible();
  // Nothing proves yet that every reply is matched, so the card may not say so.
  await expect(page.getByText("Replies are picked up for you.")).toHaveCount(0);
  await shot(page, "2b-replies-phone");

  const token = google.refreshTokens.at(-1);
  await page.getByRole("button", { name: "Disconnect Gmail" }).click();
  await expect(
    page.getByText("Gmail is disconnected, and Google has forgotten LinkTrack's permission."),
  ).toBeVisible();
  expect(google.revoked).toContain(token);
  await expect(page.getByRole("button", { name: "Connect Gmail", exact: true })).toBeVisible();
  await expect(page.getByText(/Emails not sent yet go out when you connect again/)).toBeVisible();
  await shot(page, "3-disconnected-phone");

  // The app-password setup is still one tap away.
  await page.getByRole("link", { name: /Other ways to connect/ }).click();
  await expect(page.getByText("Your email is with", { exact: true })).toBeVisible();
});

test("stopping on Google's page connects nothing and says so", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  google.options.consent = "deny";
  try {
    await page.goto("/settings/email");
    await page.getByRole("button", { name: "Connect Gmail", exact: true }).click();
    await expect(
      page.getByText("You stopped on Google's page, so nothing was connected."),
    ).toBeVisible();
  } finally {
    google.options.consent = "allow";
  }
  await expect(page.getByRole("button", { name: "Connect Gmail", exact: true })).toBeVisible();
  await shot(page, "4-cancelled");
});

test("a permission withdrawn at Google shows plainly on the test email", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await connectGmail(page, `ines-${randomUUID()}@example.com`);
  google.revoke(google.refreshTokens.at(-1) ?? "");
  await page.getByRole("button", { name: "Send a test email" }).click();
  await expect(
    page.getByText(/Google no longer lets LinkTrack send from this Gmail\. Connect Gmail again/),
  ).toBeVisible();
  await shot(page, "5-revoked");
});

test("a Disconnect that Google never heard about says where to remove it", async ({ page }) => {
  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });
  await connectGmail(page, `theo-${randomUUID()}@example.com`);
  google.options.revokeFails = true;
  try {
    await page.getByRole("button", { name: "Disconnect Gmail" }).click();
    await expect(page.getByText(/Google could not be reached/)).toBeVisible();
  } finally {
    google.options.revokeFails = false;
  }
  await expect(page.getByRole("button", { name: "Connect Gmail", exact: true })).toBeVisible();
});
