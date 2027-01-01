import { expect, test, type Page } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";

const PUBLIC_PAGES = [
  "/",
  "/features",
  "/guide",
  "/guide/email",
  "/plans",
  "/send-tracks-to-djs",
  "/see-who-listened",
  "/find-who-leaked-a-track",
] as const;
/** Every part of the guide except the one about plans. */
const GUIDE_PARTS = 26;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

/** How far the page sticks out past the right edge of the screen, in pixels. */
async function sidewaysOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

function screenshotName(path: string, device: string): string {
  return `${path === "/" ? "landing" : path.slice(1).replaceAll("/", "-")}-${device}.png`;
}

test("signed out, the landing page shows what LinkTrack can do and links to the guide, features and plans", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);

  const capabilities = page.getByRole("region", { name: "What LinkTrack can do" });
  await expect(capabilities).toBeVisible();
  await expect(capabilities.getByRole("heading", { level: 3 })).toHaveCount(6);
  await expect(
    capabilities.getByRole("heading", { name: "A private link for every person" }),
  ).toBeVisible();

  // Titles and one short line each: the detail lives on /features.
  for (const line of await capabilities.locator("li p").allInnerTexts()) {
    expect(line.trim().split(/\s+/).length, line).toBeLessThanOrEqual(8);
  }

  // High on the page, above everything else it can do. Step titles only.
  const leaks = page.getByRole("region", { name: "Leaked? Find out whose copy." });
  await expect(leaks.getByRole("heading", { level: 3 })).toHaveCount(3);
  await expect(leaks.locator("ol p")).toHaveCount(0);
  await expect(leaks.getByRole("img")).toHaveAccessibleName(/Katrin Vogel’s copy/);
  await expect(leaks).toContainText("names the copy, not the person who leaked it");
  const top = async (region: typeof leaks) => (await region.boundingBox())?.y ?? Number.NaN;
  expect(await top(leaks)).toBeLessThan(await top(capabilities));

  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
  await expect(main.getByRole("link", { name: "Create a free account" })).toHaveAttribute(
    "href",
    "/sign-up",
  );
  // Both in the header too, where a phone has room for the short name only.
  const banner = page.getByRole("banner");
  await expect(banner.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
  await expect(banner.getByRole("link", { name: "Create a free account" })).toHaveAttribute(
    "href",
    "/sign-up",
  );
  await page.setViewportSize(PHONE);
  await expect(banner.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/sign-up");
  await page.setViewportSize(DESKTOP);

  await main.getByRole("link", { name: /How to use LinkTrack/ }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole("heading", { level: 1, name: "How to use LinkTrack" })).toBeVisible();

  await page.goBack();
  await main.getByRole("link", { name: "See every feature" }).click();
  await expect(page).toHaveURL(/\/features$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "What LinkTrack can do" }),
  ).toBeVisible();

  await page.goBack();
  await main.getByRole("link", { name: /^Plans/ }).click();
  await expect(page).toHaveURL(/\/plans$/);
  await expect(page.getByRole("heading", { level: 1, name: "Plans" })).toBeVisible();

  // The header and footer link the pages to each other.
  const header = page.getByRole("navigation", { name: "Main" });
  await header.getByRole("link", { name: "How to use it" }).click();
  await expect(page).toHaveURL(/\/guide$/);
  const footer = page.getByRole("navigation", { name: "More about LinkTrack" });
  await footer.getByRole("link", { name: "Features" }).click();
  await expect(page).toHaveURL(/\/features$/);
});

test("the home page says what LinkTrack does and leads to answers artists look for", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Send unreleased tracks. See who really listened.",
    }),
  ).toBeVisible();

  const answers = page.getByRole("region", { name: "Questions artists ask" });
  await expect(answers.getByRole("link")).toHaveCount(3);
  await answers.getByRole("link", { name: /How to see who listened to your track/ }).click();
  await expect(page).toHaveURL(/\/see-who-listened$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "How to see who listened to your track" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "How LinkTrack shows it" })).toContainText(
    "a listening page of their own",
  );

  // The others, and not itself.
  const more = page.getByRole("region", { name: "More questions artists ask" });
  await expect(more.getByRole("link")).toHaveCount(2);
  await more.getByRole("link", { name: /How to find out who leaked your track/ }).click();
  await expect(page).toHaveURL(/\/find-who-leaked-a-track$/);
  await expect(page.getByRole("region", { name: "What it can’t prove" })).toContainText(
    "It names the copy, not the person who leaked it.",
  );
  await expect(
    page.getByRole("main").getByRole("link", { name: "Create a free account" }),
  ).toHaveAttribute("href", "/sign-up/artist");
});

test("nothing leads to the track pool while it is off", async ({ page }) => {
  test.skip(!canReachDatabase, "needs the suite's isolated database to sign in");
  const toPool = page.locator('a[href^="/pool"], a[href="/sign-up/listener"]');
  for (const path of ["/", "/sign-in", "/sign-up"]) {
    await page.goto(path);
    await expect(page.locator('a[href="/privacy"]').first()).toBeVisible();
    // The two doors would come in after the rest of the page.
    await page.waitForLoadState("networkidle");
    await expect(toPool).toHaveCount(0);
    await expect(page.getByText("I want to hear new music")).toHaveCount(0);
  }
  // Confirmed, because an address nobody confirmed never sees the pool.
  await signInAsNewMember(page, { ownWorkspace: true, emailVerified: true });
  await page.goto("/dashboard");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  await expect(toPool).toHaveCount(0);
});

test("the two ways in are part of the home page from its first moment", async ({
  browser,
  baseURL,
}) => {
  const plain = await browser.newPage({
    javaScriptEnabled: false,
    ...(baseURL ? { baseURL } : {}),
  });
  await plain.goto("/");
  const main = plain.getByRole("main");
  await expect(main.getByRole("link", { name: "Create a free account" }).first()).toBeVisible();
  await expect(main.getByRole("link", { name: "Sign in" })).toBeVisible();
  await plain.close();
});

test("the home page tells search engines which LinkTrack this is", async ({ page, baseURL }) => {
  await page.goto("/");
  const facts = page.locator('script[type="application/ld+json"]');
  await expect(facts).toHaveCount(1);
  expect(JSON.parse((await facts.textContent()) ?? "")).toMatchObject({
    "@graph": [
      { "@type": "WebSite", name: "LinkTrack", url: `${baseURL}/` },
      { "@type": "SoftwareApplication", name: "LinkTrack" },
    ],
  });
});

test.describe("launch video", () => {
  test.skip(
    !!process.env.E2E_EXTERNAL_BASE_URL,
    "needs the stand-in clip that only the suite's own instance is given",
  );

  test("waits for a click, starts muted and comes from this site", async ({ page }) => {
    const requested: string[] = [];
    page.on("request", (request) => requested.push(request.url()));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    const main = page.getByRole("main");
    const video = main.locator("video");
    await expect(video).toHaveAccessibleName("LinkTrack in 40 seconds. Music, no voice.");
    await expect(video).toHaveAttribute("preload", "none");
    await expect(video).toHaveAttribute("poster", "/launch/linktrack-launch-poster.jpg");
    const play = page.getByRole("button", { name: "Play the video" });
    await expect(play).toBeVisible();
    expect(
      await video.evaluate((element: HTMLVideoElement) => ({
        paused: element.paused,
        muted: element.muted,
        controls: element.controls,
        autoplay: element.autoplay,
        path: new URL(element.currentSrc || element.src).pathname,
        version: new URL(element.currentSrc || element.src).search,
      })),
    ).toMatchObject({
      paused: true,
      muted: true,
      controls: false,
      autoplay: false,
      path: "/launch/video",
      version: expect.stringMatching(/^\?v=\d+$/),
    });

    // Before it plays, Tab goes from the links above straight to Play.
    const signIn = main.getByRole("link", { name: "Sign in" });
    await signIn.focus();
    await page.keyboard.press("Tab");
    await expect(play).toBeFocused();

    // Nothing loads until the visitor asks for it.
    expect(requested.some((url) => url.includes("/launch/video"))).toBe(false);
    await page.keyboard.press("Enter");
    await expect.poll(() => requested.some((url) => url.includes("/launch/video?v="))).toBe(true);
    await expect(play).toBeHidden();
    await expect(video).toHaveJSProperty("controls", true);
    await expect(video).toBeFocused();

    // Once it plays, its controls are in the tab order.
    await signIn.focus();
    await page.keyboard.press("Tab");
    await expect(video).toBeFocused();

    const origin = new URL(page.url()).origin;
    expect(requested.filter((url) => /^https?:/.test(url) && !url.startsWith(origin))).toEqual([]);
  });

  test("is served in parts, as Safari asks for it", async ({ request }) => {
    const whole = await request.get("/launch/video");
    expect(whole.status()).toBe(200);
    expect(whole.headers()["content-type"]).toBe("video/mp4");
    expect(whole.headers()["accept-ranges"]).toBe("bytes");
    const size = (await whole.body()).length;
    expect(size).toBeGreaterThan(100);

    const part = await request.get("/launch/video", { headers: { Range: "bytes=0-1" } });
    expect(part.status()).toBe(206);
    expect(part.headers()["content-range"]).toBe(`bytes 0-1/${size}`);
    expect((await part.body()).length).toBe(2);

    const past = await request.get("/launch/video", { headers: { Range: `bytes=${size}-` } });
    expect(past.status()).toBe(416);
  });
});

test("the guide has a table of contents whose links jump to each part", async ({ page }) => {
  await page.goto("/guide");
  const contents = page.getByRole("navigation", { name: "In this guide" });
  const entries = contents.getByRole("link");
  await expect(entries).toHaveCount(GUIDE_PARTS);
  // This server has plans off, so its guide has no part about them.
  await expect(contents.getByRole("link", { name: "Your plan and storage" })).toHaveCount(0);

  for (const [name, id] of [
    ["Connect your email", "email"],
    ["Send by hand on SoundCloud, Trackstack, Instagram and WhatsApp", "by-hand"],
    ["Look around with sample data", "sample-data"],
    ["Send an EP or album", "releases"],
    ["Save a message as a template", "templates"],
    ["Use a campaign again", "copy"],
    ["Send later", "later"],
    ["See which parts people heard", "heat-map"],
    ["Write down who played it and share a report", "support"],
    ["Find out whose copy leaked", "leaks"],
    ["Inbox placement, in plain words", "inbox-placement"],
  ] as const) {
    const link = contents.getByRole("link", { name });
    await expect(link).toHaveAttribute("href", `#${id}`);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect(page.getByRole("region", { name: new RegExp(name) })).toBeInViewport();
  }
});

test("signed out, the guide leads to the page about connecting an email account", async ({
  page,
}) => {
  await page.goto("/guide");
  await page.getByRole("link", { name: "What SMTP is, and help for each email provider" }).click();
  await expect(page).toHaveURL(/\/guide\/email$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Connect your email, step by step" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "What is SMTP?" })).toContainText(
    "sends mail through your own mailbox",
  );
  for (const [provider, button, href] of [
    ["Gmail", "Open Google's app password page", "https://myaccount.google.com/apppasswords"],
    ["iCloud Mail", "Open your Apple Account", "https://account.apple.com/account/manage"],
    ["Yahoo Mail", "Open Yahoo account security", "https://login.yahoo.com/account/security"],
  ] as const) {
    const card = page.getByRole("region", { name: provider, exact: true });
    await expect(card.getByRole("link", { name: button })).toHaveAttribute("href", href);
  }
  await page.getByRole("link", { name: "How to use LinkTrack" }).click();
  await expect(page).toHaveURL(/\/guide$/);
});

test("the features page shows the newest features without promising too much", async ({ page }) => {
  await page.goto("/features");
  const card = (name: string) => page.getByRole("region", { name });
  await expect(card("Show a label who plays it")).toContainText(
    "only for people who agreed to be credited",
  );
  await expect(card("Write once, personal for everyone")).toContainText("template");
  await expect(card("Honest listening stats")).toContainText("once three people have listened");
  await expect(card("Built for artists, not agencies")).toContainText(
    "downloads keep the full quality",
  );
});

test("the plans page shows Basic, Pro and Max with their storage and no price", async ({
  page,
}) => {
  await page.goto("/plans");
  const plans = page.getByRole("list", { name: "Plans" }).locator("> li");
  await expect(plans).toHaveCount(3);
  await expect(plans.nth(0)).toContainText("Basic");
  await expect(plans.nth(0)).toContainText("1 GB");
  await expect(plans.nth(1)).toContainText("Pro");
  await expect(plans.nth(1)).toContainText("10 GB");
  await expect(plans.nth(2)).toContainText("Max");
  await expect(plans.nth(2)).toContainText("50 GB");
  const ownLook = "Your own colours and logo on your listening pages";
  await expect(plans.nth(0)).not.toContainText(ownLook);
  await expect(plans.nth(1)).toContainText(ownLook);
  await expect(plans.nth(2)).toContainText(ownLook);
  await expect(page.getByText("Paid plans open soon", { exact: false }).first()).toBeVisible();

  const text = await page.getByRole("main").innerText();
  expect(text).not.toMatch(/[$€£]|\/\s*mo\b|per month|a month|upgrade|checkout/i);
  await expect(plans.nth(1).getByRole("link")).toHaveCount(0);
  await expect(plans.nth(2).getByRole("link")).toHaveCount(0);
});

for (const [device, viewport] of [
  ["phone", PHONE],
  ["desktop", DESKTOP],
] as const) {
  test(`the public pages fit a ${device} screen without scrolling sideways`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    for (const path of PUBLIC_PAGES) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await sidewaysOverflow(page), `${path} scrolls sideways`).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: testInfo.outputPath(screenshotName(path, device)),
        fullPage: true,
      });
    }
  });
}

test.describe("signed in", () => {
  test.skip(
    !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
    "needs the suite's isolated database to sign in",
  );

  test("the same guide is one click away inside the app", async ({ page }) => {
    await signInAsNewMember(page, { ownWorkspace: true });
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Help" }).first().click();
    await expect(page).toHaveURL(/\/help\?from=%2Fdashboard$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "How to use LinkTrack" }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "In this guide" }).getByRole("link"),
    ).toHaveCount(GUIDE_PARTS);
  });

  test("Settings, Email links to the help about connecting an account", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signInAsNewMember(page, { ownWorkspace: true });
    await page.goto("/settings/email");
    const help = page.getByRole("link", { name: /See how to connect your email/ });
    await expect(help).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("settings-email-phone.png") });
    await help.click();
    await expect(page).toHaveURL(/\/help\/email$/);
    await expect(page.getByRole("region", { name: "If something goes wrong" })).toContainText(
      "The server refused the username or password.",
    );
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("link", { name: "Open email settings" }).click();
    await expect(page).toHaveURL(/\/settings\/email$/);
  });
});
