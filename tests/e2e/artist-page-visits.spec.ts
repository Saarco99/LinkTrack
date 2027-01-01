import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { artistPageDay } from "@/server/db/schema";
import { createArtistPage, withDatabase } from "./support/artist-page";
import { signInAs } from "./support/member";
import { fitsSmallPhone, shoot } from "./support/screens";

// How many people came to an artist page (ADR-0010). Who counts is in
// src/server/services/artist-page-visits.int.test.ts.

/** Somebody at an address on the internet of their own. */
const visitor = async (browser: Browser) =>
  browser.newContext({
    extraHTTPHeaders: {
      "X-Forwarded-For": `198.51.${randomInt(1, 255)}.${randomInt(1, 255)}`,
    },
  });

/** Opens the page and waits until it has said so. */
async function look(page: Page, path: string) {
  const said = page.waitForResponse((response) => response.url().endsWith(`${path}/visit`));
  await page.goto(path);
  expect((await said).status()).toBe(204);
}

const visitorsOf = (workspaceId: string) =>
  withDatabase(async (db) => {
    const days = await db
      .select()
      .from(artistPageDay)
      .where(eq(artistPageDay.workspaceId, workspaceId));
    return days.reduce((sum, day) => sum + day.visitors, 0);
  });

test("a visitor counts once, without a cookie, and the artist does not", async ({
  browser,
  page,
}) => {
  const artist = await createArtistPage();
  const context = await visitor(browser);
  const somebody = await context.newPage();
  await look(somebody, artist.path);
  expect(await visitorsOf(artist.workspaceId)).toBe(1);
  await look(somebody, artist.path);
  expect(await visitorsOf(artist.workspaceId)).toBe(1);
  await expect(somebody.getByText("Visits are counted, without cookies or names.")).toBeVisible();
  expect(await context.cookies()).toEqual([]);
  expect(await somebody.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([
    0, 0,
  ]);
  await context.close();

  const other = await visitor(browser);
  await look(await other.newPage(), artist.path);
  expect(await visitorsOf(artist.workspaceId)).toBe(2);
  await other.close();

  await signInAs(page, artist.userId);
  await look(page, artist.path);
  expect(await visitorsOf(artist.workspaceId)).toBe(2);

  // The artist reads it where they turn the page on and off.
  await page.goto("/settings/artist-page");
  const status = page.getByRole("region", { name: "Your page is on" });
  await expect(status.getByRole("definition")).toHaveText(["2", "2"]);
  await shoot(page, "artist-page-visitors");
  await fitsSmallPhone(page, "artist-page-visitors");
});

test("nobody learns from the answer whether there is a page", async ({ browser }) => {
  const artist = await createArtistPage();
  const { request } = await visitor(browser);
  const answers = [];
  for (const path of [artist.path, "/@nobody-has-this"]) {
    for (const site of ["same-origin", "cross-site"]) {
      const answer = await request.post(`${path}/visit`, { headers: { "Sec-Fetch-Site": site } });
      answers.push([answer.status(), await answer.text()]);
    }
  }
  expect(answers).toEqual(Array(4).fill([204, ""]));
});
