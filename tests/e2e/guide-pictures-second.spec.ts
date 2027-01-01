import { expect, test } from "@playwright/test";
import { pulseWav } from "./support/audio";
import { seedListenLinkForTrack } from "./support/listening";
import { queryMail } from "./support/mail-database";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { madeUpPeaks } from "./support/pool-feed";
import { emailWasSent } from "./support/sent-to-you";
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

test("capture the guide's picture of the promos sent to somebody", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1120, height: 900 });
  const place = { secondInstance: true };
  const promos = [
    ["Night Drive", "Nova Lights", 1],
    ["Low Tide", "Deni Okafor", 60 * 24 * 3],
    ["Glass Harbour", "Avery Bloom", 60 * 24 * 9],
  ] as const;
  const sent: [linkId: string, minutesAgo: number][] = [];
  for (const [title, artist, minutesAgo] of promos) {
    const { workspaceId } = await signInAsNewMember(page, { ...place, ownWorkspace: true });
    await queryMail("insert into artist_profile (workspace_id, display_name) values ($1, $2)", [
      workspaceId,
      artist,
    ]);
    const [track] = await queryMail<{ id: string }>(
      "insert into track (workspace_id, title) values ($1, $2) returning id",
      [workspaceId, title],
    );
    await queryMail(
      `insert into track_audio
         (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, duration_ms, peaks)
       values ($1, $2, $3, 'promo.mp3', 'audio/mpeg', 1000, 380000, $4)`,
      [workspaceId, track!.id, `guide/${track!.id}.mp3`, JSON.stringify(madeUpPeaks())],
    );
    const { linkId } = await seedListenLinkForTrack(workspaceId, track!.id, {}, place);
    sent.push([linkId, minutesAgo]);
    await page.context().clearCookies();
  }
  const reader = await signInAsNewMember(page, {
    ...place,
    ownWorkspace: true,
    emailVerified: true,
  });
  await queryMail("update \"user\" set email = 'mara@example.com' where id = $1", [reader.userId]);
  await queryMail(
    "insert into workspace_plan_grant (workspace_id, plan, note) values ($1, 'pro', 'Guide')",
    [reader.workspaceId],
  );
  for (const [linkId, minutesAgo] of sent) {
    await emailWasSent(linkId, "mara@example.com", { ...place, minutesAgo });
  }
  // The sound comes from the test.
  await page.route(/\/l\/[^/]+\/audio/, (route) =>
    route.fulfill({ contentType: "audio/wav", body: pulseWav(30) }),
  );
  await page.goto("/pool/inbox?show=sent");
  await page.getByRole("button", { name: "Play Night Drive" }).click();
  await expect(page.getByRole("region", { name: "Playing" })).toBeVisible();
  await shotOf(page, "sent-to-you", page.getByRole("heading", { level: 1 }).first(), {
    to: page.getByRole("region", { name: "Playing" }),
  });
});
