import { expect, test } from "@playwright/test";
import { seedHeatMap, seedWaveform } from "./support/heat-map";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

/** Set to a folder to keep pictures of the screens. */
const shots = process.env.HEAT_MAP_SHOTS;

test("the heat map shows what people heard and replayed", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { trackId, campaignId } = await seedHeatMap(workspaceId, [
    [
      [0, 60_000, 1],
      [60_000, 75_000, 2],
      [75_000, 120_000, 1],
    ],
    [
      [0, 50_000, 1],
      [60_000, 75_000, 2],
    ],
    [[0, 90_000, 1]],
    [[0, 20_000, 1]],
  ]);

  await page.goto(`/tracks/${trackId}`);
  const section = page.getByRole("region", { name: "Where people listened" });
  await expect(section.getByText("4 people heard part of this track.")).toBeVisible();
  await expect(section.getByText("Most replayed: 1:00 to 1:15, by 2 people.")).toBeVisible();

  const strip = section.getByRole("slider", { name: "Listening heat map of Night Drive" });
  const box = await strip.boundingBox();
  if (!box) throw new Error("the heat map strip has no size");
  // 1:05 of 2:00.
  await strip.hover({ position: { x: (box.width * 65.5) / 120, y: box.height / 2 } });
  await expect(
    section.getByText("1:05: heard by 3 of 4 people, replayed by 2 people"),
  ).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/track-desktop.png`, fullPage: true });

  await page.mouse.move(0, 0);
  await strip.focus();
  await page.keyboard.press("End");
  await expect(strip).toHaveAttribute("aria-valuetext", "1:59: heard by 1 of 4 people");
  await page.keyboard.press("Home");
  await expect(strip).toHaveAttribute("aria-valuetext", "0:00: heard by 4 of 4 people");

  await page.goto(`/campaigns/${campaignId}/review`);
  const report = page.getByRole("region", { name: "Campaign results" });
  await expect(report.getByRole("heading", { name: "Where people listened" })).toBeVisible();
  await expect(report.getByText("Most replayed: 1:00 to 1:15, by 2 people.")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/campaign-desktop.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/tracks/${trackId}`);
  await expect(strip).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  if (shots) await section.screenshot({ path: `${shots}/track-phone.png` });
});

test("the heat map lines up with the player's waveform", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { trackId } = await seedHeatMap(workspaceId, [
    [
      [0, 60_000, 1],
      [60_000, 90_000, 2],
    ],
    [[30_000, 120_000, 1]],
    [[55_000, 80_000, 1]],
    // Someone who heard a three-minute version before the file was uploaded.
    [[0, 180_000, 1]],
  ]);
  await seedWaveform(workspaceId, trackId);

  for (const [name, size] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(size);
    await page.goto(`/tracks/${trackId}`);
    const player = page.getByRole("slider", { name: /^Position in Night Drive/ });
    const strip = page.getByRole("slider", { name: /^Listening heat map/ });
    await expect(player).toBeVisible();
    await expect(strip).toBeVisible();
    await expect(page.getByText("3 people heard part of this track.")).toBeVisible();
    await expect(page.getByText(/^1 visit is not on this map, because/)).toBeVisible();
    const [above, below] = await Promise.all([player.boundingBox(), strip.boundingBox()]);
    expect(Math.abs((above?.x ?? 0) - (below?.x ?? 99))).toBeLessThanOrEqual(1);
    expect(Math.abs((above?.width ?? 0) - (below?.width ?? 99))).toBeLessThanOrEqual(1);
    if (shots) await page.screenshot({ path: `${shots}/waveform-${name}.png` });
  }
});

test("with too few listeners the heat map waits instead of guessing", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const { trackId } = await seedHeatMap(workspaceId, [[[0, 120_000, 1]], [[0, 30_000, 2]]]);

  await page.goto(`/tracks/${trackId}`);
  const section = page.getByRole("region", { name: "Where people listened" });
  await expect(section.getByText(/appears once 3 people have listened.*So far: 2\./)).toBeVisible();
  await expect(section.getByRole("slider")).toHaveCount(0);
  if (shots) await section.screenshot({ path: `${shots}/not-enough-listeners.png` });
});
