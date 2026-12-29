import { expect, test, type Page, type Route } from "@playwright/test";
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
  // Read-only until the page is ready; a key pressed on a list before that is lost.
  await expect(searchField(page)).toBeEditable();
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
      await expect(page.getByRole("group", { name: "How Dora Example gets it" })).toHaveCount(0);

      // How each person gets it stands on the row, also before they are picked.
      await expect(person(page, "Ana")).toHaveAccessibleDescription("Email");
      await expect(person(page, "Cleo")).toHaveAccessibleDescription("WhatsApp, by hand");
      // Ben has one way only, so there is nothing to choose.
      await expect(page.getByRole("group", { name: "How Ben Example gets it" })).toHaveCount(0);
      const ways = page.getByRole("group", { name: "How Ana Example gets it" });
      // The boxes name the channel only; a screen reader still hears who sends.
      await expect(ways).not.toContainText("SoundCloud, by hand");
      await expect(ways.getByLabel("SoundCloud for Ana Example")).toHaveAccessibleDescription(
        /^You send it by hand/,
      );
      await ways.getByLabel("SoundCloud for Ana Example").check();
      await expect(person(page, "Ana")).toBeChecked();
      await expect(person(page, "Ana")).toHaveAccessibleDescription("SoundCloud, by hand");
      await shot(page, `03-change-${size}`);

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

    test("two ways for one person take two presses, and none takes them off", async ({ page }) => {
      const { workspaceId } = await openStep(page);
      const email = page.getByLabel("Email for Ana Example");
      const soundcloud = page.getByLabel("SoundCloud for Ana Example");
      await person(page, "Ana").check();
      await expect(email).toBeChecked();
      await soundcloud.check();
      await expect(person(page, "Ana")).toHaveAccessibleDescription("Email · SoundCloud, by hand");
      await expect(picked(page, 1)).toBeVisible();
      await email.uncheck();
      await soundcloud.uncheck();
      await expect(person(page, "Ana")).not.toBeChecked();

      // The keyboard does the same.
      await email.focus();
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");
      await expect(person(page, "Ana")).toBeChecked();
      await page.getByRole("button", { name: "Next: write the message" }).click();
      await expect(page).toHaveURL(/\/message$/);
      expect(await recipients(workspaceId)).toEqual([
        "Ana Example email",
        "Ana Example soundcloud",
      ]);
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

test("a person with every channel keeps the name in one piece on any screen", async ({ page }) => {
  const { workspaceId } = await openStep(page);
  await query(
    `update contact set instagram_handle = 'ana.example', whatsapp_number = '+447700900124',
       trackstack_inbox_url = 'https://trackstack.app/ana-example'
     where workspace_id = $1 and name = 'Ana Example'`,
    [workspaceId],
  );
  const name = page.getByText("Ana Example", { exact: true });
  for (const width of [320, 390, 640, 768, 820, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    const ways = page.getByRole("group", { name: "How Ana Example gets it" });
    await expect(ways.getByRole("checkbox")).toHaveCount(5);
    const box = await name.boundingBox();
    expect(box?.height, `${width}: the name is on one line`).toBeLessThan(30);
    expect(await sideways(page), `${width}: nothing sticks out`).toBe(false);
    if (width === 768) await shot(page, "09-every-channel-tablet");
  }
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

/** More contacts than the page loads at once: the last ones by name are also on "late". */
async function openCrowd(page: Page, size: number) {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, []);
  await query(
    `insert into contact (workspace_id, name, email, email_normalized, tags)
     select $1::uuid, 'Person ' || lpad(n::text, 4, '0'), 'p' || n || '@example.com',
       'p' || n || '@example.com',
       case when n > $2::int - 10 then array['late', 'everyone'] else array['everyone'] end
     from generate_series(1, $2::int) n`,
    [workspaceId, size],
  );
  return { workspaceId, campaignId, step: `/campaigns/${campaignId}/recipients` };
}

const PEOPLE_ANSWERS = "**/api/campaigns/*/people?**";
const searchField = (page: Page) => page.getByLabel("Search by name, email or number");
const crowd = (page: Page, number: string) => page.getByLabel(`Person ${number}`, { exact: true });

/** Holds the answers about people back until `release`. */
async function holdPeople(page: Page) {
  const held: Route[] = [];
  let holding = true;
  await page.route(PEOPLE_ANSWERS, (route) => (holding ? void held.push(route) : route.continue()));
  return {
    held,
    release: async () => {
      holding = false;
      // The page may have given up on one in the meantime.
      await Promise.all(held.map((route) => route.continue().catch(() => undefined)));
    },
  };
}

test("with more contacts than one page loads, search and lists ask the server", async ({
  page,
}) => {
  const { campaignId, step } = await openCrowd(page, 620);
  // Opened on a list, as from the list's own page: also when nobody on it is among the first.
  await page.goto(`${step}?tag=late`);
  await expect(crowd(page, "0611")).toBeVisible();
  await expect(page.getByText("10 people", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("First 500 people", { exact: true })).toBeVisible();
  await expect(page.getByText("Only the first 500 contacts are listed here.")).toBeVisible();

  // The whole list, also the people who are not on the page.
  await page.getByRole("button", { name: "everyone 620 people" }).click();
  await expect(page.getByText("620 people picked from “everyone”.", { exact: true })).toBeVisible();
  await expect(picked(page, 620)).toBeVisible();
  await expect(page.getByText("First 500 people", { exact: true })).toBeVisible();

  // The search does not work once, and does the second time.
  await page.route(PEOPLE_ANSWERS, (route) => route.abort());
  await searchField(page).fill("p620@");
  await expect(page.getByText("The search did not work.")).toBeVisible();
  await page.unroute(PEOPLE_ANSWERS);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(crowd(page, "0620")).toBeChecked();

  // The server answers only the artist, about their own contacts.
  const address = `/api/campaigns/${campaignId}/people?q=Person`;
  expect((await page.request.get(address)).status()).toBe(200);
  const other = await signInAsNewMember(page, { ownWorkspace: true });
  // Someone to list, so an empty answer is about the campaign that is not theirs.
  await addContacts(other.workspaceId, [{ name: "Person Example" }]);
  expect(await (await page.request.get(address)).json()).toEqual({ people: [], complete: true });
  await page.context().clearCookies();
  expect((await page.request.get(address, { maxRedirects: 0 })).status()).toBe(401);
});

test("a list too long to add at once says who is left out", async ({ page }) => {
  const { step } = await openCrowd(page, 1510);
  await page.goto(step);
  await page.getByRole("button", { name: "everyone 1,510 people" }).click();
  await expect(
    page.getByText(
      "1,500 people picked from “everyone”. LinkTrack adds 1,500 people at most at once: 10 more on it are not picked. Search for them below.",
    ),
  ).toBeVisible();
  // One more is too many, and the page says so instead of doing nothing.
  await searchField(page).fill("p1510@");
  await crowd(page, "1510").check();
  await expect(bar(page).getByText("You can add 1,500 at most at once.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Next: write the message" })).toBeDisabled();
});

test("Next and the step bar wait for a list that is still loading", async ({ page }) => {
  const { workspaceId, step } = await openCrowd(page, 505);
  await page.goto(step);
  const late = page.getByRole("button", { name: "late 10 people" });
  const next = page.getByRole("button", { name: "Next: write the message" });
  const count = async () => (await recipients(workspaceId)).length;

  // Somebody is picked already, so nothing else holds Next back.
  await crowd(page, "0001").check();
  let answers = await holdPeople(page);
  await late.click();
  await expect.poll(() => answers.held.length).toBe(1);
  await next.click();
  // Long enough to have gone on without the list.
  await page.waitForTimeout(1500);
  expect(await recipients(workspaceId)).toEqual([]);
  await expect(bar(page).getByText("Loading “late”…")).toBeVisible();
  await expect(page).toHaveURL(/\/recipients$/);
  await answers.release();
  await expect(page).toHaveURL(/\/message$/);
  await expect(page.getByRole("status").filter({ hasText: "11 messages added." })).toBeVisible();
  expect(await count()).toBe(11);
  await page.unroute(PEOPLE_ANSWERS);

  // The step bar too, with nobody picked but the list on its way.
  await query("delete from campaign_recipient where workspace_id = $1", [workspaceId]);
  await page.goto(step);
  answers = await holdPeople(page);
  await late.click();
  await expect.poll(() => answers.held.length).toBe(1);
  await page
    .getByRole("navigation", { name: "Campaign steps" })
    .getByRole("link", { name: "Message" })
    .click();
  await expect(bar(page).getByText("Loading “late”…")).toBeVisible();
  await answers.release();
  await expect(page).toHaveURL(/\/message$/);
  await expect.poll(count).toBe(10);
  await page.unroute(PEOPLE_ANSWERS);

  // A list that does not come keeps the artist here, and says so at the button.
  await query("delete from campaign_recipient where workspace_id = $1", [workspaceId]);
  await page.goto(step);
  await crowd(page, "0001").check();
  await page.route(PEOPLE_ANSWERS, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.abort();
  });
  await late.click();
  await next.click();
  await expect(bar(page).getByRole("alert")).toContainText("“late” could not be loaded.");
  await expect(page).toHaveURL(/\/recipients$/);
  await expect(next).toBeEnabled();
  expect(await count()).toBe(0);
});

test("a late answer to an older search does not replace the newer one", async ({ page }) => {
  const { step } = await openCrowd(page, 505);
  await page.goto(step);
  await expect(crowd(page, "0001")).toBeVisible();
  const asked: Route[] = [];
  await page.route(PEOPLE_ANSWERS, (route) => {
    asked.push(route);
    // Only the first one is held back.
    return asked.length === 1 ? undefined : route.continue();
  });
  await searchField(page).fill("p504@");
  await expect.poll(() => asked.length).toBe(1);
  await searchField(page).fill("p505@");
  await expect(crowd(page, "0505")).toBeVisible();
  await asked[0]?.continue().catch(() => undefined);
  await page.waitForTimeout(1000);
  await expect(crowd(page, "0505")).toBeVisible();
  await expect(crowd(page, "0504")).toHaveCount(0);
  // Nor did it make the page ask once more.
  expect(asked).toHaveLength(2);
});

test("coming back to the people step starts clean", async ({ page }) => {
  await openStep(page);
  const steps = page.getByRole("navigation", { name: "Campaign steps" });
  const djs = page.getByRole("button", { name: "djs 4 people" });
  const panel = page.getByRole("region", { name: "People you picked" });
  await djs.click();
  await picked(page, 3).click();
  await expect(panel).toBeVisible();
  await page.getByRole("button", { name: "Next: write the message" }).click();
  await expect(page).toHaveURL(/\/message$/);

  // With the browser's Back button, and through the step bar.
  const startsClean = async () => {
    await expect(page).toHaveURL(/\/recipients$/);
    await expect(page.getByRole("heading", { name: "In this campaign (3)" })).toBeVisible();
    await expect(page.getByText(/picked from “djs”/)).toHaveCount(0);
  };
  await page.goBack();
  await startsClean();
  await steps.getByRole("link", { name: "Message" }).click();
  await expect(page).toHaveURL(/\/message$/);
  await steps.getByRole("link", { name: "People" }).click();
  await startsClean();
  await person(page, "Finn").check();
  await expect(picked(page, 1)).toBeVisible();
  await expect(panel).toHaveCount(0);

  // The same after leaving without saving.
  await page.getByRole("button", { name: "labels 3 people" }).click();
  await expect(page.getByText(/picked from “labels”/)).toBeVisible();
  await page.getByRole("link", { name: "← All campaigns" }).click();
  await page
    .getByRole("alertdialog", { name: "Leave without saving?" })
    .getByRole("button", { name: "Leave without saving" })
    .click();
  await expect(page).toHaveURL(/\/campaigns$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/recipients$/);
  await expect(person(page, "Finn")).not.toBeChecked();
  await expect(page.getByText(/picked from “labels”/)).toHaveCount(0);
});

test("a row says that somebody got the track before and is in this campaign", async ({ page }) => {
  const { workspaceId, campaignId } = await openStep(page);
  await query(
    `with earlier as (
       insert into campaign (workspace_id, name, track_id, link_expiry_days)
       select $1::uuid, 'Spring promo', track_id, 30 from campaign where id = $2::uuid returning id
     ), places as (
       insert into campaign_recipient (workspace_id, campaign_id, contact_id, channel,
         display_name_snapshot)
       select $1::uuid, campaigns.id, contact.id, 'email', contact.name
       from contact, (select id from earlier union select $2::uuid) campaigns
       where contact.workspace_id = $1::uuid and contact.name = 'Ana Example'
       returning id, campaign_id
     )
     insert into message (workspace_id, campaign_recipient_id, to_address, subject, body, state,
       sent_at)
     select $1::uuid, id, 'ana@example.com', 'Night Drive', 'Hi',
       case when campaign_id = $2::uuid then 'draft'::message_state else 'sent'::message_state end,
       case when campaign_id = $2::uuid then null else timestamptz '2026-12-03 12:00Z' end
     from places`,
    [workspaceId, campaignId],
  );
  await page.reload();
  await expect(person(page, "Ana")).toHaveAccessibleDescription(
    "SoundCloud, by hand Already in this campaign by Email. Already got this track on Dec 3, 2026.",
  );
});

test("what is pressed before the page is ready is not shown as picked", async ({ page }) => {
  const { workspaceId } = await signInAsNewMember(page, { ownWorkspace: true });
  const campaignId = await seedCampaign(workspaceId, [{ name: "Gwen Example" }]);
  await addContacts(workspaceId, PEOPLE.slice(0, 6));
  const held: Route[] = [];
  let holding = true;
  await page.route("**/_next/static/**/*.js", (route) =>
    holding ? void held.push(route) : route.continue(),
  );
  await page.goto(`/campaigns/${campaignId}/recipients`, { waitUntil: "commit" });
  const ana = person(page, "Ana");
  const search = searchField(page);
  await expect(ana).toBeVisible();
  // As a finger does it: a control that is off or read-only takes nothing.
  await ana.evaluate((box: HTMLInputElement) => box.click());
  await search.focus();
  await page.keyboard.type("ben");
  expect(held.length).toBeGreaterThan(0);

  holding = false;
  await Promise.all(held.map((route) => route.continue()));
  // React has taken over, and nothing else was pressed: what shows is what counts.
  await expect
    .poll(() =>
      ana.evaluate((box) => Object.keys(box).some((key) => key.startsWith("__reactProps"))),
    )
    .toBe(true);
  await page.waitForTimeout(500);
  await expect(bar(page).getByRole("button", { name: /picked$/ })).toHaveCount(0);
  await expect(ana).not.toBeChecked();
  await expect(search).toHaveValue("");
  await ana.check();
  await expect(picked(page, 1)).toBeVisible();
});

test("a button that goes away hands the focus on", async ({ page }) => {
  const lists = Array.from({ length: 9 }, (_, index) => `list ${index + 1}`);
  await openStep(page, [
    { name: "Ana Example", lists, genres: ["techno"] },
    { name: "Ben Example" },
  ]);
  await page.getByRole("button", { name: "Show all 9 lists" }).press("Enter");
  await expect.soft(page.getByRole("button", { name: "list 7 1 person" })).toBeFocused();

  const filter = page.getByRole("button", { name: /^Filter/ });
  await filter.click();
  await page.getByLabel("Genre").selectOption("techno");
  await page.getByRole("button", { name: "Clear filters" }).press("Enter");
  await expect.soft(filter).toBeFocused();

  await searchField(page).fill("nobody");
  await page.getByRole("button", { name: "Clear filters" }).press("Enter");
  await expect.soft(page.getByText("2 people", { exact: true })).toBeFocused();
});

test("Try again hands the focus to what it finds", async ({ page }) => {
  const { step } = await openCrowd(page, 505);
  await page.goto(step);
  await page.route(PEOPLE_ANSWERS, (route) => route.abort());
  await searchField(page).fill("p505@");
  await expect(page.getByText("The search did not work.")).toBeVisible();
  await page.unroute(PEOPLE_ANSWERS);
  await page.getByRole("button", { name: "Try again" }).press("Enter");
  await expect(page.getByText("1 person", { exact: true })).toBeFocused();
});
