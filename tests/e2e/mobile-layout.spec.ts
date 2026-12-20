import { expect, test, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "./config";
import { canReachDatabase, signInAsNewMember } from "./support/member";
import { seedSentDashboard } from "./support/sent";

test.skip(
  !canReachDatabase || !!process.env.E2E_EXTERNAL_BASE_URL,
  "needs the suite's isolated database to seed lists",
);

// An iPhone 13/14 screen. Lists must fit it without scrolling sideways, the
// page or a table inside it (maintainer request, 2026-12-17).
const PHONE = { width: 390, height: 844 };

/** Elements that stick out of the screen or scroll sideways inside it. */
async function sidewaysOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const viewport = window.innerWidth;
    const found: string[] = [];
    if (document.documentElement.scrollWidth > viewport) {
      found.push(`page ${document.documentElement.scrollWidth}px > ${viewport}px`);
    }
    for (const element of document.querySelectorAll<HTMLElement>("main *")) {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const scrolls =
        (style.overflowX === "auto" || style.overflowX === "scroll") &&
        element.scrollWidth > element.clientWidth + 1 &&
        // The campaign step tabs scroll on purpose.
        element.closest("nav") === null;
      if (scrolls || element.tagName === "TABLE") {
        const rect = element.getBoundingClientRect();
        if (scrolls || rect.right > viewport + 1) {
          found.push(
            `${element.tagName.toLowerCase()}.${element.className.toString().slice(0, 60)}`,
          );
        }
      }
    }
    return found;
  });
}

async function seedLongNames(workspaceId: string): Promise<{ contactId: string }> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    const { rows } = await pool.query<{ id: string }>(
      `insert into contact (workspace_id, name, alias, email, email_normalized, tags, genres)
       values ($1, 'Maximiliana Longname-Example', 'DJ Maximiliana', $2, $2,
         $3, $4) returning id`,
      [
        workspaceId,
        "maximiliana.longname@example.com",
        ["radio", "festival", "label-owner", "tastemaker"],
        ["Melodic house", "Progressive house", "Organic house"],
      ],
    );
    const contactId = rows[0]?.id;
    if (!contactId) throw new Error("contact insert returned no row");
    return { contactId };
  } finally {
    await pool.end();
  }
}

test("lists fit an iPhone screen without sideways scrolling", async ({ page }) => {
  await page.setViewportSize(PHONE);
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  await seedSentDashboard(workspaceId);
  const { contactId } = await seedLongNames(workspaceId);

  await page.goto("/campaigns");
  const campaignLink = page.getByRole("link", { name: "Night Drive promo" });
  await expect(campaignLink).toBeVisible();
  const campaignHref = await campaignLink.getAttribute("href");
  if (!campaignHref) throw new Error("campaign link has no href");

  const pages = [
    "/campaigns",
    "/contacts",
    "/tracks",
    "/sent",
    "/sent/queue",
    "/dashboard",
    "/help/report",
    `${campaignHref}/recipients`,
    `${campaignHref}/message`,
    `${campaignHref}/review`,
    `/contacts/${contactId}`,
    "/contacts/lists",
    "/contacts/lists/view?name=label-owner",
  ];
  for (const path of pages) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    expect.soft(await sidewaysOverflow(page), path).toEqual([]);
  }
});
