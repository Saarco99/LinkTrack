import { expect, test, type APIRequestContext } from "@playwright/test";
import { seedListenLink } from "./support/listening";
import { clearLegalPages } from "./support/admin";
import { canReachDatabase } from "./support/member";

// The app that shows the preview reads the page once and runs no scripts.
const WHATSAPP = { "User-Agent": "WhatsApp/2.24.6.77 A" };

const PAGES = [
  { path: "/", title: "LinkTrack: private promo links for unreleased tracks" },
  { path: "/features", title: "What LinkTrack can do" },
  { path: "/guide", title: "How to use LinkTrack" },
  { path: "/guide/email", title: "Connect your email, step by step" },
  { path: "/send-tracks-to-djs", title: "How to send unreleased tracks to DJs and labels" },
  { path: "/see-who-listened", title: "How to see who listened to your track" },
  { path: "/find-who-leaked-a-track", title: "How to find out who leaked your track" },
  { path: "/plans", title: "LinkTrack plans" },
  { path: "/privacy", title: "Privacy policy" },
] as const;

/** The page's head as a preview app gets it. */
async function headOf(request: APIRequestContext, path: string): Promise<string> {
  const html = await (await request.get(path, { headers: WHATSAPP })).text();
  const [head, ...rest] = html.split("</head>");
  expect(rest, `${path} has a head`).not.toHaveLength(0);
  return head ?? "";
}

const contentOf = (head: string, name: string) =>
  new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(head)?.[1];

test("every public page has a share preview and says what it is about", async ({
  request,
  baseURL,
}) => {
  const descriptions = new Set<string>();
  for (const { path, title } of PAGES) {
    const head = await headOf(request, path);
    expect(head, path).toContain(`<title>${title}</title>`);
    expect(contentOf(head, "og:title"), path).toBe(title);
    expect(contentOf(head, "og:image"), path).toBe(`${baseURL}/linktrack-share.png`);
    expect(contentOf(head, "twitter:card"), path).toBe("summary_large_image");
    const canonical = /<link rel="canonical" href="([^"]*)"/.exec(head)?.[1] ?? "";
    expect(new URL(canonical).href, path).toBe(new URL(path, baseURL).href);
    const description = contentOf(head, "description") ?? "";
    expect(contentOf(head, "og:description"), path).toBe(description);
    descriptions.add(description);
  }
  expect(descriptions.size).toBe(PAGES.length);

  const picture = await request.get("/linktrack-share.png");
  expect(picture.status()).toBe(200);
  expect(picture.headers()["content-type"]).toBe("image/png");
});

test("people see the title in their browser tab too", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(PAGES[0].title);
  await page.goto("/features");
  await expect(page).toHaveTitle("What LinkTrack can do");
});

test("robots.txt blocks nothing and names the sitemap", async ({ request, baseURL }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).not.toContain("Disallow");
  expect(robots).toContain(`Sitemap: ${baseURL}/sitemap.xml`);
});

test("the sitemap names the public pages that exist and nothing else", async ({
  request,
  baseURL,
}) => {
  test.skip(!canReachDatabase, "needs the e2e database");
  await clearLegalPages();
  const xml = await (await request.get("/sitemap.xml")).text();
  const listed = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
  expect(listed).toEqual(PAGES.map(({ path }) => new URL(path, baseURL).href));
});

test("a listening page stays out of search and has no share preview", async ({ request }) => {
  test.skip(
    !canReachDatabase || (!!process.env.E2E_EXTERNAL_BASE_URL && !process.env.E2E_ENCRYPTION_KEY),
    "needs the instance's database and key",
  );
  const { token } = await seedListenLink();
  const response = await request.get(`/l/${token}`, { headers: WHATSAPP });
  expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow, noarchive");
  const html = await response.text();
  expect(html).toContain('<meta name="robots" content="noindex, nofollow"');
  expect(html).not.toMatch(/og:|twitter:|rel="canonical"/);
});
