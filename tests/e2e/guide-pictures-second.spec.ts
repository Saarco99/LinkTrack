import { expect, test } from "@playwright/test";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { GUIDE_LIMITS, shotOf } from "./support/guide-pictures";

/*
 * The guide's pictures of screens that only the second instance has: plans,
 * Connect SoundCloud and open sign-up (the main instance closes it once it has
 * an owner). The rest are in guide-pictures.spec.ts. Nothing here talks to
 * SoundCloud: the picture is of the box before connecting.
 */

test.skip(
  process.env.CAPTURE_GUIDE_PICTURES !== "1",
  "set CAPTURE_GUIDE_PICTURES=1 to remake the guide's pictures",
);
test.skip(!canReachDatabase, "the guide's pictures need the isolated E2E database and app");

test.use({ timezoneId: "Europe/London", ...GUIDE_LIMITS });

test("capture the guide's pictures of sign-up, plans and Connect SoundCloud", async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });

  // Signed out.
  await page.goto("/sign-up/artist");
  await page.waitForLoadState("networkidle");
  await shotOf(page, "account", page.locator("form").first(), {
    from: page.getByRole("heading", { level: 1 }).first(),
    tight: true,
  });

  await signInAsNewMember(page, { ownWorkspace: true, secondInstance: true });

  await page.goto("/settings/plan");
  await expect(page.getByRole("heading", { name: "You are on Basic" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shotOf(page, "plan", page.getByRole("heading", { level: 1 }).first(), { height: 800 });

  await page.goto("/settings/profile");
  const box = page.getByRole("region", { name: "SoundCloud" });
  await expect(box.getByRole("button", { name: "Connect SoundCloud", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shotOf(page, "soundcloud", box, { tight: true });
});
