import { expect, test, type Page } from "@playwright/test";
import { query, seedCampaign } from "./support/campaign-message";
import { canReachDatabase, signInAsNewMember } from "./support/member";

test.skip(
  !canReachDatabase,
  "set E2E_DATABASE_URL and E2E_AUTH_SECRET to the external instance's database and secret",
);

// Fictional people, example.com addresses and Ofcom's drama numbers only
// (CLAUDE.md §9). Nothing is sent from the people step.

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

/** Set E2E_SHOTS to a folder to keep a picture of each screen. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.E2E_SHOTS;
  if (!folder) return;
  // Buttons ease into their new width.
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${folder}/${name}.png` });
}

interface Contact {
  name: string;
  lists?: string[];
  genres?: string[];
  soundcloud?: boolean;
  /** Only this number: they are reached on WhatsApp. */
  whatsapp?: string;
  doNotContact?: boolean;
}

async function addContacts(workspaceId: string, people: readonly Contact[]): Promise<void> {
  for (const [index, person] of people.entries()) {
    const handle = `${person.name.toLowerCase().replace(/\W+/g, "-")}-${index}`;
    const email = person.whatsapp ? null : `${handle}@example.com`;
    const soundcloud = person.soundcloud ? `https://soundcloud.com/${handle}` : null;
    await query(
      `insert into contact (workspace_id, name, email, email_normalized, soundcloud_url,
         soundcloud_url_normalized, whatsapp_number, tags, genres, do_not_contact)
       values ($1, $2, $3, $3, $4, $4, $5, $6, $7, $8)`,
      [
        workspaceId,
        person.name,
        email,
        soundcloud,
        person.whatsapp ?? null,
        person.lists ?? [],
        person.genres ?? [],
        person.doNotContact ?? false,
      ],
    );
  }
}

const PEOPLE: Contact[] = [
  { name: "Ana Example", lists: ["djs"], genres: ["techno"], soundcloud: true },
  { name: "Ben Example", lists: ["djs"], genres: ["house"] },
  { name: "Cleo Example", lists: ["djs", "labels"], whatsapp: "+447700900123" },
  { name: "Dora Example", lists: ["djs"], doNotContact: true },
  { name: "Emil Example", lists: ["labels"], soundcloud: true },
  { name: "Finn Example", lists: ["labels"] },
  { name: "Gwen Example" },
  // Enough for a second page of the list.
  ...Array.from({ length: 18 }, (_, index) => ({
    name: `Guest ${String(index + 1).padStart(2, "0")} Example`,
  })),
];

async function openStep(page: Page, people: readonly Contact[] = PEOPLE) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, []);
  await addContacts(workspaceId, people);
  await page.goto(`/campaigns/${campaignId}/recipients`);
  await expect(page.getByLabel(people[0]?.name ?? "", { exact: true }).first()).toBeVisible();
  return { workspaceId, campaignId };
}

const person = (page: Page, name: string) => page.getByLabel(`${name} Example`, { exact: true });
const bar = (page: Page) => page.locator("[data-step-bar]");
const picked = (page: Page, count: number) =>
  bar(page).getByRole("button", { name: `${count} picked`, exact: true });

async function sideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
}

async function recipients(workspaceId: string): Promise<string[]> {
  const rows = await query<{ who: string }>(
    `select display_name_snapshot || ' ' || channel as who from campaign_recipient
     where workspace_id = $1 order by 1`,
    [workspaceId],
  );
  return rows.map((row) => row.who);
}

for (const [size, use] of [
  ["phone", { viewport: PHONE, hasTouch: true, isMobile: true }],
  ["desktop", { viewport: DESKTOP }],
] as const) {
  test.describe(`on a ${size}`, () => {
    test.use(use);

    test("a whole list goes along with two presses", async ({ page }) => {
      const { workspaceId } = await openStep(page);
      await shot(page, `01-start-${size}`);

      await page.getByRole("button", { name: "djs 4 people" }).click();
      await expect(
        page.getByText("3 people picked from “djs”. 1 cannot be picked.", { exact: true }),
      ).toBeVisible();
      await expect(picked(page, 3)).toBeVisible();
      await shot(page, `02-list-picked-${size}`);
      await page.getByRole("button", { name: "Next: write the message" }).click();
      await expect(page).toHaveURL(/\/message$/);
      await expect(page.getByRole("status").filter({ hasText: "3 messages added." })).toBeVisible();
      expect(await recipients(workspaceId)).toEqual([
        "Ana Example email",
        "Ben Example email",
        "Cleo Example whatsapp",
      ]);
    });

    test("a second press takes a list off, and leaves who was picked another way", async ({
      page,
    }) => {
      await openStep(page);
      const djs = page.getByRole("button", { name: "djs 4 people" });
      const labels = page.getByRole("button", { name: "labels 3 people" });
      await person(page, "Ana").check();
      await djs.click();
      await labels.click();
      await expect(picked(page, 5)).toBeVisible();
      await expect(djs).toHaveAttribute("aria-pressed", "true");

      await djs.click();
      await expect(page.getByText("“djs” is not picked any more.")).toBeVisible();
      await expect(djs).toHaveAttribute("aria-pressed", "false");
      // Ana by her own row, Cleo through the other list.
      await expect(person(page, "Ana")).toBeChecked();
      await expect(person(page, "Cleo")).toBeChecked();
      await expect(person(page, "Ben")).not.toBeChecked();
      await expect(picked(page, 4)).toBeVisible();
    });

    test("one other channel, and somebody who cannot be picked", async ({ page }) => {
      const { workspaceId } = await openStep(page);
      const dora = person(page, "Dora");
      await expect(dora).toBeDisabled();
      await expect(dora).toHaveAccessibleDescription("Do not contact");
      await expect(page.getByRole("button", { name: /^Change how Dora/ })).toHaveCount(0);

      // How each person gets it stands on the row, also before they are picked.
      await expect(person(page, "Ana")).toHaveAccessibleDescription("Email");
      await expect(person(page, "Cleo")).toHaveAccessibleDescription("WhatsApp, by hand");
      await page.getByRole("button", { name: "Change how Ana Example gets it" }).click();
      await page.getByLabel("SoundCloud for Ana Example").check();
      await expect(person(page, "Ana")).toBeChecked();
      await expect(person(page, "Ana")).toHaveAccessibleDescription("SoundCloud, by hand");
      await shot(page, `03-change-${size}`);
      await page.getByRole("button", { name: "Change how Ana Example gets it" }).click();
      await expect(page.getByLabel("SoundCloud for Ana Example")).toHaveCount(0);

      await page.getByRole("button", { name: "Add 1 and pick more" }).click();
      await expect(page.getByRole("status").filter({ hasText: "1 message added." })).toBeFocused();
      expect(await recipients(workspaceId)).toEqual(["Ana Example soundcloud"]);
      // What was added is no longer picked, and the row says what they get already.
      await expect(bar(page).getByRole("button", { name: /picked$/ })).toHaveCount(0);
      await expect(person(page, "Ana")).not.toBeChecked();
      await expect(person(page, "Ana")).toHaveAccessibleDescription(
        "Email Already in this campaign by SoundCloud",
      );
      // The list does not write to her a second time on another channel.
      await page.getByRole("button", { name: "djs 4 people" }).click();
      await expect(
        page.getByText("2 people picked from “djs”. 1 is in this campaign already."),
      ).toBeVisible();
      await expect(person(page, "Ana")).not.toBeChecked();
    });

    test("picks survive a search, a filter and a change of page", async ({ page }) => {
      await openStep(page);
      await person(page, "Ana").check();

      // No Apply: the list follows the typing, and Enter does not go on.
      const search = page.getByLabel("Search by name, email or number");
      await search.fill("guest 1");
      await expect(page.getByText("9 people", { exact: true })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "9 people found" })).toHaveCount(1);
      await expect(person(page, "Ana")).toHaveCount(0);
      await search.press("Enter");
      await person(page, "Guest 11").check();
      await search.fill("07700 900");
      await person(page, "Cleo").check();
      await search.fill("");

      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(person(page, "Ana")).toHaveCount(0);
      await person(page, "Guest 18").check();
      await page.getByRole("button", { name: "Previous", exact: true }).click();

      await page.getByRole("button", { name: "Filter", exact: true }).click();
      await page.getByLabel("Genre").selectOption("house");
      await expect(page.getByText("Only house", { exact: true })).toBeVisible();
      await expect(person(page, "Ana")).toHaveCount(0);
      await person(page, "Ben").check();
      await shot(page, `04-filter-${size}`);
      await expect(picked(page, 5)).toBeVisible();
      await page.getByRole("button", { name: "Clear filters" }).click();
      for (const name of ["Ana", "Ben", "Cleo", "Guest 11"]) {
        await expect(person(page, name)).toBeChecked();
      }
      await expect(page).toHaveURL(/\/recipients$/);
    });

    test("the bar shows who is picked, and takes one off", async ({ page }) => {
      const { workspaceId } = await openStep(page);
      await page.getByRole("button", { name: "djs 4 people" }).click();
      await picked(page, 3).click();
      const panel = page.getByRole("region", { name: "People you picked" });
      await expect(panel).toBeFocused();
      await expect(panel.getByRole("listitem")).toHaveCount(3);
      await expect(panel).toContainText("WhatsApp, by hand");
      await shot(page, `05-who-is-picked-${size}`);

      await panel.getByRole("button", { name: "Remove Ben Example" }).click();
      await expect(panel.getByRole("listitem")).toHaveCount(2);
      await expect(panel.getByRole("button", { name: "Remove Cleo Example" })).toBeFocused();
      await expect(person(page, "Ben")).not.toBeChecked();
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await expect(picked(page, 2)).toBeFocused();

      // The main button is never behind the people.
      await picked(page, 2).click();
      await page.getByRole("button", { name: "Next: write the message" }).click();
      await expect(page).toHaveURL(/\/message$/);
      expect(await recipients(workspaceId)).toEqual(["Ana Example email", "Cleo Example whatsapp"]);
    });
  });
}

test.describe("room on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("six people fit, and every control is big enough for a finger", async ({ page }) => {
    await openStep(page);
    await page.getByRole("button", { name: "djs 4 people" }).click();
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByRole("button", { name: "Change how Ana Example gets it" }).click();
    await picked(page, 3).click();
    const small = await page
      .locator("section[aria-labelledby=add-heading], [data-step-bar]")
      .evaluateAll((parts) =>
        parts.flatMap((part) =>
          [...part.querySelectorAll("button, select, input:not([type=hidden]), a")]
            .map((control) => control.closest("label") ?? control)
            .filter((target) => target.getBoundingClientRect().height < 44)
            .map((target) => target.textContent),
        ),
      );
    expect(small).toEqual([]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Change how Ana Example gets it" }).click();

    await person(page, "Ana").evaluate((box) => {
      const list = box.closest("ul");
      if (list) window.scrollBy(0, list.getBoundingClientRect().top - 70);
    });
    const barTop = (await bar(page).boundingBox())?.y ?? 0;
    const boxes = await page.locator("[data-person]").evaluateAll((all) =>
      all.map((box) => {
        const row = box.closest("li")?.getBoundingClientRect();
        return { top: row?.top ?? 0, bottom: row?.bottom ?? 0 };
      }),
    );
    // Between the bar at the top and the one with the main button.
    const fit = boxes.filter((row) => row.top >= 60 && row.bottom <= barTop).length;
    expect(fit).toBeGreaterThanOrEqual(6);
    await shot(page, "06-people-on-one-screen-phone");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await shot(page, "07-end-of-the-page-phone");

    await page.setViewportSize({ width: 320, height: 640 });
    expect(await sideways(page)).toBe(false);
    await picked(page, 3).click();
    expect(await sideways(page)).toBe(false);
    await expect(page.getByRole("button", { name: "Next: write the message" })).toBeInViewport({
      ratio: 1,
    });
    await shot(page, "08-narrow-phone");
  });
});

test("the keyboard picks a person and a list", async ({ page }) => {
  await openStep(page);
  const djs = page.getByRole("button", { name: "djs 4 people" });
  await djs.focus();
  await page.keyboard.press("Enter");
  await expect(picked(page, 3)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(bar(page).getByRole("button", { name: /picked$/ })).toHaveCount(0);
  await person(page, "Finn").focus();
  await page.keyboard.press("Space");
  await expect(picked(page, 1)).toBeVisible();
  // The last one removed: the panel goes, and the focus is not lost.
  await picked(page, 1).press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Remove Finn Example" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(person(page, "Finn")).not.toBeChecked();
  await expect(page.getByRole("group", { name: "Add contacts" })).toBeFocused();
});

test("leaving asks, and Back keeps the picks", async ({ page }) => {
  await openStep(page);
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await expect(page).toHaveURL(/\/campaigns$/);
  await page.getByRole("link", { name: "Night Drive promo" }).first().click();
  await expect(page).toHaveURL(/\/recipients$/);
  await person(page, "Ana").check();
  await page.getByLabel("Search by name, email or number").fill("ben");
  await person(page, "Ben").check();

  await page.getByRole("link", { name: "← All campaigns" }).click();
  const leave = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await leave.getByRole("button", { name: "Stay here" }).click();
  await expect(picked(page, 2)).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/campaigns$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/recipients$/);
  await expect(picked(page, 2)).toBeVisible();

  await page.getByRole("link", { name: "← All campaigns" }).click();
  await leave.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/campaigns$/);
});

test("two people with one name show their address", async ({ page }) => {
  await openStep(page, [
    { name: "Alex Example" },
    { name: "Alex Example" },
    { name: "Bo Example" },
  ]);
  await expect(page.getByText("alex-example-0@example.com")).toBeVisible();
  await expect(page.getByText("alex-example-1@example.com")).toBeVisible();
  await expect(page.getByText("bo-example-2@example.com")).toHaveCount(0);
});

test("with more contacts than one page loads, search and lists ask the server", async ({
  page,
}) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, []);
  await query(
    `insert into contact (workspace_id, name, email, email_normalized, tags)
     select $1::uuid, 'Person ' || lpad(n::text, 3, '0'), 'p' || n || '@example.com',
       'p' || n || '@example.com',
       case when n > 610 then array['late', 'all of them'] else array['all of them'] end
     from generate_series(1, 620) n`,
    [workspaceId],
  );
  // Opened on a list, as from the list's own page: also when nobody on it is among the first.
  await page.goto(`/campaigns/${campaignId}/recipients?tag=late`);
  await expect(page.getByLabel("Person 611", { exact: true })).toBeVisible();
  await expect(page.getByText("10 people", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("First 500 people", { exact: true })).toBeVisible();
  await expect(page.getByText("Only the first 500 contacts are listed here.")).toBeVisible();

  // It never says that everyone was picked when they were not.
  await page.getByRole("button", { name: "all of them 620 people" }).click();
  await expect(
    page.getByText(
      "500 people picked from “all of them”. The list is too long to pick at once: 120 more people on it are not picked.",
    ),
  ).toBeVisible();
  await expect(picked(page, 500)).toBeVisible();

  // The search does not work once, and does the second time.
  const people = "**/api/campaigns/*/people?**";
  await page.route(people, (route) => route.abort());
  const search = page.getByLabel("Search by name, email or number");
  await search.fill("p620@");
  await expect(page.getByText("The search did not work.")).toBeVisible();
  await page.unroute(people);
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByLabel("Person 620", { exact: true }).check();
  await picked(page, 501).click();
  await expect(page.getByRole("button", { name: "Remove Person 620" })).toBeAttached();

  // The server answers only the artist, about their own contacts.
  const address = `/api/campaigns/${campaignId}/people?q=Person`;
  expect((await page.request.get(address)).status()).toBe(200);
  await signInAsNewMember(page, { ownWorkspace: true });
  expect(await (await page.request.get(address)).json()).toEqual({ people: [], complete: true });
  await page.context().clearCookies();
  expect((await page.request.get(address, { maxRedirects: 0 })).status()).toBe(401);
});
