import { devices, expect, test, type BrowserContext, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import { E2E_BASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";

const PASSWORD = "correct horse battery staple";
const baseURL = process.env.E2E_EXTERNAL_BASE_URL ?? E2E_BASE_URL;

// A visitor of its own, so the sign-ins here do not use up the limits of other specs.
test.use({ extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.61" } });

const field = (page: Page) => page.getByLabel("Authentication code");
const pasteButton = (page: Page) => page.getByRole("button", { name: "Paste code" });
const refused = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "That code is not valid. Try again." });

async function copy(page: Page, text: string) {
  await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
}

/** As if the password was right a moment ago. Only the page looks at this cookie. */
async function codeIsDue(context: BrowserContext) {
  await context.addCookies([
    { name: `${AUTH_COOKIE_PREFIX}.two_factor`, value: "waiting", url: baseURL },
  ]);
}

/** Refuses every code in place of the server, and returns what arrived. */
async function refuseCodes(page: Page): Promise<string[]> {
  const sent: string[] = [];
  await page.route("**/api/auth/two-factor/verify-totp", async (route) => {
    sent.push((route.request().postDataJSON() as { code: string }).code);
    await route.fulfill({ status: 401, json: { code: "INVALID_CODE", message: "Invalid code" } });
  });
  return sent;
}

async function openCodePage(page: Page): Promise<string[]> {
  await codeIsDue(page.context());
  const sent = await refuseCodes(page);
  await page.goto("/two-factor");
  return sent;
}

test.describe("with the clipboard", () => {
  test.beforeEach(({ context }) =>
    context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL }),
  );

  test("one press pastes the code and sends it, and a refused code is not sent again", async ({
    page,
  }) => {
    const sent = await openCodePage(page);
    await copy(page, "LinkTrack 123 456");
    await pasteButton(page).click();
    await expect(refused(page)).toBeVisible();
    await expect(field(page)).toHaveValue("123456");
    expect(sent).toEqual(["123456"]);

    // The same code again waits for a press on Verify.
    await pasteButton(page).click();
    await expect(pasteButton(page)).toBeEnabled();
    await field(page).press("End");
    await field(page).press("Space");
    await expect(field(page)).toHaveValue("123456 ");
    expect(sent).toEqual(["123456"]);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect.poll(() => sent).toEqual(["123456", "123456"]);
    await expect(refused(page)).toBeVisible();

    await copy(page, "654-321");
    await pasteButton(page).click();
    await expect.poll(() => sent).toEqual(["123456", "123456", "654321"]);
  });

  test("pasting with the keyboard works, also with a space in the code", async ({ page }) => {
    const sent = await openCodePage(page);
    await copy(page, "123 456");
    await field(page).focus();
    await page.keyboard.press("ControlOrMeta+V");
    await expect(refused(page)).toBeVisible();
    expect(sent).toEqual(["123456"]);
  });

  test("something else that was copied is neither shown nor sent", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url() + (request.postData() ?? "")));
    const sent = await openCodePage(page);
    await copy(page, "my private note 42");
    await pasteButton(page).click();
    await expect(page.getByText("There is no code in what you copied.")).toBeVisible();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveAccessibleDescription("There is no code in what you copied.");
    await expect(field(page)).toHaveValue("");
    await expect(page.locator("body")).not.toContainText("private note");
    expect(sent).toEqual([]);
    expect(requests.filter((request) => request.includes("private"))).toEqual([]);

    await field(page).pressSequentially("1");
    await expect(page.getByText("There is no code in what you copied.")).toHaveCount(0);
  });
});

test("typed digits are sent at the sixth, once, and with a space between them", async ({
  page,
}) => {
  const sent = await openCodePage(page);
  await field(page).pressSequentially("123 45");
  expect(sent).toEqual([]);
  await field(page).pressSequentially("6");
  // The press that many people add out of habit.
  await field(page).press("Enter");
  await expect(refused(page)).toBeVisible();
  expect(sent[0]).toBe("123456");

  const before = sent.length;
  await field(page).fill("");
  await field(page).pressSequentially("111222");
  await expect.poll(() => sent.slice(before)).toEqual(["111222"]);
});

test("a second send does not start while the first one waits for its answer", async ({ page }) => {
  await codeIsDue(page.context());
  let arrived = 0;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/auth/two-factor/verify-totp", async (route) => {
    arrived += 1;
    await held;
    await route.fulfill({ status: 401, json: { code: "INVALID_CODE", message: "Invalid code" } });
  });
  await page.goto("/two-factor");
  await field(page).fill("123456");
  await field(page).press("Enter");
  await field(page).press("Enter");
  await expect.poll(() => arrived).toBe(1);
  answer();
  await expect(refused(page)).toBeVisible();
  expect(arrived).toBe(1);
});

test("without permission the button says so and leads to the field", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.readText = () => Promise.reject(new DOMException("", "NotAllowedError"));
  });
  await openCodePage(page);
  await pasteButton(page).click();
  await expect(page.getByText("LinkTrack was not allowed to read what you copied.")).toBeVisible();
  await expect(field(page)).toBeFocused();
});

test("a browser that cannot paste for a page shows no button", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  const sent = await openCodePage(page);
  await field(page).fill("123456");
  await expect(refused(page)).toBeVisible();
  expect(sent).toEqual(["123456"]);
  await expect(page.getByText("Paste code")).toHaveCount(0);
});

test("a backup code has no paste button and waits for the press", async ({ page }) => {
  const sent = await openCodePage(page);
  await expect(pasteButton(page)).toBeVisible();
  await page.getByRole("button", { name: "Use a backup code instead" }).click();
  await expect(pasteButton(page)).toHaveCount(0);
  await page.getByLabel("Backup code").fill("123456");
  expect(sent).toEqual([]);
});

test("the page is there as long as a code is due, and everybody else is led on", async ({
  page,
  context,
}) => {
  await page.goto("/two-factor");
  await expect(page).toHaveURL(/\/sign-in$/);

  await codeIsDue(context);
  // Where the Home Screen icon leads.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/two-factor$/);
  await page.reload();
  await expect(field(page)).toBeVisible();

  await page.getByRole("link", { name: "Go back to sign-in" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByLabel("Password")).toBeVisible();
});

test("the code field fits a small phone", async ({ browser }) => {
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({
      viewport: { width, height: 700 },
      hasTouch: width < 1000,
      baseURL,
    });
    const page = await context.newPage();
    await openCodePage(page);
    await expect(pasteButton(page)).toBeVisible();
    const room = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(room).toBe(0);
    // "123 456" in full.
    expect((await field(page).boundingBox())!.width).toBeGreaterThan(90);
    await page.screenshot({ path: test.info().outputPath(`code-${width}.png`) });
    await context.close();
  }
});

test.describe("an artist with two-step sign-in", () => {
  test.skip(!canReachDatabase, "needs the e2e database");

  async function startSetup(page: Page): Promise<OTPAuth.TOTP> {
    await page.getByLabel("Confirm your password").fill(PASSWORD);
    await page.getByRole("button", { name: "Set up two-step sign-in" }).click();
    const secret = (await page.getByTestId("totp-setup-key").textContent())?.trim() ?? "";
    return new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  }

  async function openSecurity(page: Page): Promise<string> {
    const { email } = await signInAsNewMember(page, { ownWorkspace: true });
    await page.goto("/settings/security");
    await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Repeat the new password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create password" }).click();
    await expect(page.getByLabel("Confirm your password")).toBeVisible();
    return email;
  }

  test("sets it up in the phone's own app", async ({ page, context, browser }) => {
    await openSecurity(page);
    for (const [device, scheme] of [
      ["iPhone 15", "apple-otpauth:"],
      ["Pixel 7", "otpauth:"],
    ] as const) {
      const phone = await browser.newContext({
        ...devices[device],
        baseURL,
        storageState: await context.storageState(),
      });
      const phonePage = await phone.newPage();
      await phonePage.goto("/settings/security");
      const { secret } = await startSetup(phonePage);
      const link = phonePage.getByRole("link", { name: "Set it up on this phone" });
      const href = new URL((await link.getAttribute("href")) ?? "");
      expect(href.protocol).toBe(scheme);
      expect(href.searchParams.get("secret")?.replace(/=+$/, "")).toBe(secret.base32);
      await expect(phonePage.getByText(/offers the code above the keyboard/)).toHaveCount(
        device === "iPhone 15" ? 1 : 0,
      );
      await phonePage.screenshot({
        path: test.info().outputPath(`setup-${scheme.replace(":", "")}.png`),
        fullPage: true,
      });
      await phone.close();
    }
  });

  test("signs in with one press", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
    const email = await openSecurity(page);
    const totp = await startSetup(page);
    await expect(page.getByRole("link", { name: "Set it up on this phone" })).toHaveCount(0);
    await copy(page, totp.generate());
    await pasteButton(page).click();
    // The backup codes stay until the artist goes on.
    await expect(page.getByLabel("Enter the 6-digit code to finish")).toHaveValue(/^\d{6}$/);
    await expect(page.getByTestId("backup-codes")).toBeVisible();
    await page.getByRole("button", { name: "Turn on two-step sign-in" }).click();
    await expect(page.getByText("Two-step sign-in is on.")).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/two-factor$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/two-factor$/);
    const code = totp.generate();
    await copy(page, `${code.slice(0, 3)} ${code.slice(3)}`);
    await pasteButton(page).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    // Nothing is due any more.
    await page.goto("/two-factor");
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
