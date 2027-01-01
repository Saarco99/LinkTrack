import { eq } from "drizzle-orm";
import { expect, test, type Page } from "@playwright/test";
import {
  artistPage,
  artistPageAddress,
  artistPagePart,
  track,
  trackReleaseLink,
} from "@/server/db/schema";
import { createArtistPage, linkPicture, withDatabase } from "./support/artist-page";
import { unreadableText } from "./support/readable";

// The public page of an artist, linktrack.app/@name (ADR-0010).

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 640 };
const COMPUTER = { width: 1280, height: 860 };

const dayFromNow = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A small square in two colours, as the artist's browser would send it. */
async function squarePicture(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const context = canvas.getContext("2d")!;
    const sky = context.createLinearGradient(0, 0, 0, 512);
    sky.addColorStop(0, "#2a1450");
    sky.addColorStop(1, "#ff8a4c");
    context.fillStyle = sky;
    context.fillRect(0, 0, 512, 512);
    context.fillStyle = "#ffd166";
    context.beginPath();
    context.arc(256, 230, 120, 0, 7);
    context.fill();
    return canvas.toDataURL("image/webp", 0.8);
  });
  return Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
}

const shows = [
  { date: dayFromNow(-20), place: "Long Gone Club", city: "Berlin", url: null },
  { date: dayFromNow(30), place: "Club Example", city: "Berlin", url: "https://t.example.com/1" },
  { date: dayFromNow(400), place: "Tiny Bar", city: null, url: null },
];

async function createFullPage(page: Page, look: "classic" | "headliner") {
  const picture = await squarePicture(page);
  return createArtistPage({
    look,
    picture,
    bio: "Melodic house and late trains.\nNew music on the first Friday of the month.",
    links: {
      soundcloud: "https://soundcloud.com/linktrack-seed",
      instagram: "https://www.instagram.com/linktrack.seed",
      website: "https://nova.example.com",
    },
    parts: [
      {
        kind: "link",
        title: "Low Tide drum pack",
        note: "120 sounds, free",
        url: "https://shop.example.com/drums",
        standsOut: true,
        ...(await linkPicture(picture)),
      },
      { kind: "shows", title: "Shows", shows },
      { kind: "link", title: "Shirts and records", url: "https://shop.example.com" },
      { kind: "text", title: "Hello", note: "I play long sets.\nSend me your demos." },
      { kind: "booking", title: "Book me", email: "bookings@example.com" },
    ],
  });
}

for (const look of ["classic", "headliner"] as const) {
  test(`the look "${look}" fits every screen and loads nothing from anywhere else`, async ({
    page,
    baseURL,
  }) => {
    const { path } = await createFullPage(page, look);
    const asked: string[] = [];
    const problems: string[] = [];
    page.on("request", (request) => asked.push(request.url()));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(error.message));

    for (const size of [COMPUTER, PHONE, SMALL_PHONE]) {
      await page.setViewportSize(size);
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1, name: "Nova Lights" })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Low Tide drum pack/ })).toBeVisible();
      await expect(page.getByText("Long Gone Club")).toHaveCount(0);
      const tooWide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(tooWide).toBe(0);
      expect(await unreadableText(page)).toEqual([]);
    }
    expect(asked.length).toBeGreaterThan(5);
    expect(asked.filter((url) => !url.startsWith(`${baseURL}/`))).toEqual([]);
    expect(problems).toEqual([]);
    expect(await page.context().cookies()).toEqual([]);
  });
}

test("the page is small, strict, and sends its headers once", async ({ page, request }) => {
  const { path } = await createFullPage(page, "headliner");
  const response = await request.get(path);
  const headers = response.headers();
  expect((await response.body()).length).toBeLessThan(40_000);
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect(headers["set-cookie"]).toBeUndefined();
  expect(headers["x-robots-tag"]).toBeUndefined();
  for (const [name, value] of [
    ["referrer-policy", "no-referrer"],
    ["x-content-type-options", "nosniff"],
    ["x-frame-options", "DENY"],
  ]) {
    const sent = response.headersArray().filter((one) => one.name.toLowerCase() === name);
    expect(sent.map((one) => one.value)).toEqual([value]);
  }
  const font = await request.get("/fonts/anton-latin-v1.woff2");
  expect(font.headers()["cache-control"]).toContain("immutable");
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false, viewport: PHONE });
  test("dates open in their place, and the address for bookings comes with one press", async ({
    page,
    browser,
  }) => {
    const other = await browser.newPage();
    const { path } = await createFullPage(other, "classic");
    await other.close();
    await page.goto(path);
    await expect(page.getByText("Club Example")).toBeHidden();
    await page.getByText("Shows", { exact: true }).click();
    await expect(page.getByText("Club Example")).toBeVisible();
    await expect(page.getByRole("link", { name: /Tickets/ })).toHaveAttribute(
      "href",
      "https://t.example.com/1",
    );

    await page.getByRole("button", { name: "Book me" }).click();
    await expect(page.getByRole("link", { name: /bookings@example\.com/ })).toHaveAttribute(
      "href",
      "mailto:bookings@example.com",
    );
    await expect(page.getByRole("heading", { level: 1, name: "Nova Lights" })).toBeVisible();
  });
});

test("the address for bookings is not in the page until somebody asks", async ({ page }) => {
  const { path } = await createFullPage(page, "headliner");
  const response = await page.goto(path);
  expect(await response?.text()).not.toContain("bookings@example.com");

  // With the keyboard, and without leaving the page.
  await page.getByRole("button", { name: "Book me" }).focus();
  await page.keyboard.press("Enter");
  const link = page.getByRole("link", { name: /bookings@example\.com/ });
  await expect(link).toBeFocused();
  expect(new URL(page.url()).pathname).toBe(path);
});

test("a page with a name in Hebrew runs from right to left", async ({ page }) => {
  const { path } = await createArtistPage({
    name: "נובה לייטס",
    look: "headliner",
    picture: await squarePicture(page),
    bio: "האוס מלודי ורכבות לילה.",
    parts: [
      { kind: "link", title: "המסע בלילה", url: "https://example.com/1" },
      { kind: "shows", title: "הופעות", shows },
    ],
  });
  for (const size of [PHONE, COMPUTER]) {
    await page.setViewportSize(size);
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    const edge = await page.getByRole("heading", { level: 1 }).evaluate((heading) => {
      const range = document.createRange();
      range.selectNodeContents(heading);
      return heading.getBoundingClientRect().right - range.getBoundingClientRect().right;
    });
    expect(Math.abs(edge)).toBeLessThan(2);
  }
});

test("a track that is not out cannot be on the page, also when it was", async ({
  page,
  request,
}) => {
  const { path, workspaceId } = await createArtistPage();
  const change = (values: Partial<typeof track.$inferInsert>) =>
    withDatabase((db) =>
      db.update(track).set(values).where(eq(track.workspaceId, workspaceId)).then(),
    );
  await withDatabase(async (db) => {
    const [row] = await db
      .insert(track)
      .values({ workspaceId, title: "Hidden Song", status: "scheduled" })
      .returning({ id: track.id });
    await db.insert(trackReleaseLink).values({
      workspaceId,
      trackId: row!.id,
      position: 1,
      url: "https://nova.bandcamp.com/track/hidden-song",
    });
    await db
      .insert(artistPagePart)
      .values({ workspaceId, kind: "release", position: 0, trackId: row!.id });
  });
  const source = async () => (await request.get(path)).text();
  expect(await source()).not.toMatch(/hidden.song/i);

  await change({ status: "released", releaseDate: dayFromNow(-1) });
  await page.goto(path);
  await page.getByText("Hidden Song").click();
  await expect(page.getByRole("link", { name: "Bandcamp" })).toBeVisible();

  await change({ status: "scheduled", releaseDate: dayFromNow(9) });
  expect(await source()).not.toMatch(/hidden.song/i);
});

test("every address without a page gets the same answer", async ({ page, request }) => {
  const off = await createArtistPage();
  await withDatabase(async (db) => {
    await db
      .update(artistPage)
      .set({ isOn: false })
      .where(eq(artistPage.workspaceId, off.workspaceId));
  });
  const answers = [];
  const unknown = ["/@nobody-has-this", "/@admin", "/@x", "/@%F0%9F%8E%B5", off.path];
  // Nor does one of them lead to another page of the app.
  const elsewhere = ["/@../sign-in", "/@%2e%2e/sign-in", "/%40../l/nobody", "/@nobody/settings"];
  for (const path of [...unknown, ...elsewhere]) {
    const response = await request.get(path);
    const headers = Object.keys(response.headers()).sort();
    const body = (await response.text()).replaceAll(/nonce="[^"]+"/g, "");
    answers.push({ status: response.status(), headers, body });
  }
  for (const answer of answers) expect(answer).toEqual(answers[0]);
  expect(answers[0]?.status).toBe(404);

  await page.goto(off.path);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to the home page" })).toBeVisible();
  expect(await unreadableText(page)).toEqual([]);
});

test("an address works with capital letters, and an old one leads to the new one", async ({
  page,
}) => {
  const { path, workspaceId, address } = await createArtistPage();
  await page.goto(path.toUpperCase());
  expect(new URL(page.url()).pathname).toBe(path);

  const next = `${address}-2`;
  await withDatabase(async (db) => {
    await db
      .update(artistPageAddress)
      .set({ replacedAt: new Date() })
      .where(eq(artistPageAddress.workspaceId, workspaceId));
    await db.insert(artistPageAddress).values({ workspaceId, address: next });
  });
  await page.goto(path);
  expect(new URL(page.url()).pathname).toBe(`/@${next}`);
  await expect(page.getByRole("heading", { level: 1, name: "Nova Lights" })).toBeVisible();
});
