import { mkdirSync } from "node:fs";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Cookie,
  type Page,
} from "@playwright/test";
import { startFakePush, type FakePush } from "../support/fake-push";
import { E2E_FAKE_PUSH_PORT, E2E_MAIL_BASE_URL } from "./config";
import { becomeListener } from "./support/listener";
import { queryMail } from "./support/mail-database";
import { signInAsNewMember } from "./support/member";
import { signOut } from "./support/person-menu";

// Runs against the second instance (playwright.config.ts), where the pool is
// open. A browser on a test computer cannot reach the service of its company,
// so its address is one at a stand-in on this machine. The rest is real: the
// question, the file the browser keeps, and the notification it shows.
const SHOTS = process.env.NOTIFICATION_SCREENSHOTS;
const PHONE = { width: 390, height: 844 };
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";

// The lighter Chromium that tests use says no to every notification. On a Mac
// the full one hands them to the system, which may drop some of many. So it
// shows its own here, as it does where the system has no place for them.
test.use({
  channel: "chromium",
  launchOptions: { args: ["--disable-features=NativeNotifications"] },
});

let service: FakePush;
test.beforeAll(async () => {
  service = await startFakePush(E2E_FAKE_PUSH_PORT);
});
test.afterAll(() => service.close());

type Device = ReturnType<FakePush["newDevice"]>;

/** The browser remembers its address until somebody takes it back, as a real one does. */
async function giveAddress(context: BrowserContext, { subscription }: Device) {
  await context.addInitScript(({ endpoint, p256dh, auth }) => {
    if (typeof PushManager === "undefined") return;
    const KEPT = "test:subscription";
    const subscriptionOf = (key: string) => ({
      options: { applicationServerKey: Uint8Array.from(JSON.parse(key) as number[]).buffer },
      toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
      unsubscribe: async () => {
        localStorage.removeItem(KEPT);
        return true;
      },
    });
    Object.assign(PushManager.prototype, {
      getSubscription: async () => {
        const kept = localStorage.getItem(KEPT);
        return kept ? subscriptionOf(kept) : null;
      },
      subscribe: async (options: { applicationServerKey: Uint8Array }) => {
        const key = JSON.stringify([...options.applicationServerKey]);
        localStorage.setItem(KEPT, key);
        return subscriptionOf(key);
      },
    });
  }, subscription);
}

async function open(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}) {
  const device = service.newDevice();
  const context = await browser.newContext({
    baseURL: E2E_MAIL_BASE_URL,
    viewport: PHONE,
    permissions: ["notifications"],
    ...options,
  });
  await giveAddress(context, device);
  return { context, device, page: await context.newPage() };
}
const artist = (page: Page) =>
  signInAsNewMember(page, { ownWorkspace: true, secondInstance: true, emailVerified: true });

const card = (page: Page) => page.getByTestId("notifications");
const button = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const devicesOf = async (userId: string) => {
  const [row] = await queryMail<{ count: number }>(
    "select count(*)::int as count from push_device where user_id = $1",
    [userId],
  );
  return row!.count;
};
const registrations = (page: Page) =>
  page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);

interface WorkerScope {
  registration: ServiceWorkerRegistration;
  isShown: Promise<void>;
}

/**
 * What a service would do: hand the message to the browser. Done when the
 * browser has shown it. Chromium forgets a notification when somebody asks for
 * the list while it is still on its way to the screen, so no test may look
 * earlier.
 */
async function deliver(page: Page, message: Record<string, string>) {
  const [worker] = page.context().serviceWorkers();
  await worker!.evaluate(() => {
    const scope = globalThis as unknown as WorkerScope;
    const { registration } = scope;
    scope.isShown = new Promise((resolve) => {
      registration.showNotification = (...notification) => {
        // Only this one: the browser's own function is there again after it.
        Reflect.deleteProperty(registration, "showNotification");
        const shown = registration.showNotification(...notification);
        resolve(shown);
        return shown;
      };
    });
  });
  const devtools = await page.context().newCDPSession(page);
  const registered = new Promise<string>((resolve) =>
    devtools.on("ServiceWorker.workerRegistrationUpdated", ({ registrations: [first] }) => {
      if (first) resolve(first.registrationId);
    }),
  );
  await devtools.send("ServiceWorker.enable");
  await devtools.send("ServiceWorker.deliverPushMessage", {
    origin: E2E_MAIL_BASE_URL,
    registrationId: await registered,
    data: JSON.stringify(message),
  });
  await worker!.evaluate(() => (globalThis as unknown as WorkerScope).isShown);
}
const shown = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return (await registration.getNotifications()).map(({ title, body, tag }) => ({
      title,
      body,
      tag,
    }));
  });
/** A press on a notification about this page. No test can press the system's own window. */
async function press(page: Page, path: string) {
  await deliver(page, { kind: "plays", title: "2 people played your music", body: "", path });
  await expect.poll(() => shown(page)).toHaveLength(1);
  const [worker] = page.context().serviceWorkers();
  await worker!.evaluate(async () => {
    const scope = globalThis as unknown as {
      registration: ServiceWorkerRegistration;
      dispatchEvent: (event: Event) => boolean;
      NotificationEvent: new (name: string, init: { notification: Notification }) => Event;
    };
    const [notification] = await scope.registration.getNotifications();
    scope.dispatchEvent(
      new scope.NotificationEvent("notificationclick", { notification: notification! }),
    );
  });
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await card(page).scrollIntoViewIfNeeded();
  for (const [size, width] of Object.entries({ small: 320, phone: 390, computer: 1280 })) {
    await page.setViewportSize({ width, height: 844 });
    await card(page).screenshot({ path: `${SHOTS}/${name}-${size}.png` });
  }
  await page.setViewportSize(PHONE);
}

/** Nothing sideways on a small phone, in both reading directions. */
async function fitsPhone(page: Page) {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const dir of ["ltr", "rtl"]) {
    await page.evaluate((value) => (document.documentElement.dir = value), dir);
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider, dir).toBeLessThanOrEqual(0);
  }
  await page.evaluate(() => (document.documentElement.dir = "ltr"));
  await page.setViewportSize(PHONE);
}

test("an artist turns them on, sees a test, chooses, and turns them off", async ({ browser }) => {
  const { context, device, page } = await open(browser);
  const { userId } = await artist(page);
  await page.goto("/settings/profile");
  await expect(card(page).getByText("Off for this device.")).toBeVisible();
  // Nothing is kept in a browser whose owner did not ask for it.
  expect(await registrations(page)).toBe(0);
  await shot(page, "1-off");

  // By keyboard, and the keyboard stays on the button.
  await button(page, "Turn on notifications").focus();
  await page.keyboard.press("Enter");
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  await expect(card(page).getByRole("status")).toHaveText(/^Turned on\./);
  await expect(button(page, "Turn off")).toBeFocused();
  expect(await registrations(page)).toBe(1);
  expect(await devicesOf(userId)).toBe(1);

  await button(page, "Send a test").click();
  await expect(card(page).getByRole("status")).toHaveText(/^Sent\./);
  const [message] = device.messages();
  expect(message).toEqual({
    kind: "test",
    title: "Notifications work",
    body: "This is how LinkTrack tells you that something is new.",
    path: "/settings/profile",
  });
  await shot(page, "2-on");
  await fitsPhone(page);

  await deliver(page, message!);
  await expect
    .poll(() => shown(page))
    .toEqual([{ title: message!.title, body: message!.body, tag: message!.kind }]);

  // Names are off until somebody asks for them, on this device. A test shows how it looks.
  const names = card(page).getByRole("checkbox", { name: "Show names and track titles" });
  await expect(names).not.toBeChecked();
  await expect(card(page).getByText(/^Anyone who sees your screen can read this\./)).toBeVisible();
  await names.focus();
  await page.keyboard.press("Space");
  await expect(card(page).getByRole("status")).toHaveText("Saved.");
  await expect(card(page).getByText(/On this device it also says who it was/)).toBeVisible();
  await button(page, "Send a test").click();
  await expect(card(page).getByRole("status")).toHaveText(/^Sent\./);
  expect(device.messages().at(-1)).toMatchObject({
    title: "Mara Example played your music",
    body: "Night Drive. This is a test: the name and the title are made up.",
  });
  await shot(page, "2-names");
  await fitsPhone(page);

  // What they are about counts for the account, and lasts.
  const plays = card(page).getByRole("checkbox", { name: "Plays" });
  await expect(card(page).getByRole("checkbox")).toHaveCount(6);
  await plays.uncheck();
  await expect(card(page).getByRole("status")).toHaveText("Saved.");
  await page.reload();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  // Whoever opens LinkTrack sees what is new, so the screen is empty again.
  await expect.poll(() => shown(page)).toEqual([]);
  await expect(plays).not.toBeChecked();
  await expect(names).toBeChecked();
  await expect(card(page).getByRole("checkbox", { name: "Downloads" })).toBeChecked();

  await button(page, "Turn off").click();
  await expect(card(page).getByText("Off for this device.")).toBeVisible();
  await expect(card(page).getByRole("checkbox")).toHaveCount(0);
  expect(await devicesOf(userId)).toBe(0);
  expect(await registrations(page)).toBe(0);
  await context.close();
});

test("signing out takes them away, here and on the server", async ({ browser }) => {
  const { context, page } = await open(browser, { viewport: { width: 1280, height: 900 } });
  const { userId } = await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  await signOut(page);
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await devicesOf(userId)).toBe(0);
  expect(await registrations(page)).toBe(0);
  await context.close();
});

/** A day without LinkTrack. */
const runOut = (userId: string) =>
  queryMail("update session set expires_at = now() - interval '1 hour' where user_id = $1", [
    userId,
  ]);
/**
 * The same person signs in again: another session, for the cookies from before.
 * The browser lost them when LinkTrack found that the sign-in had run out.
 */
const signInAgain = async (userId: string, context: BrowserContext, cookies: Cookie[]) => {
  await queryMail(
    `with old as (
       update session set token = token || '-old' where user_id = $1
       returning user_id, left(token, -4) as token
     )
     insert into session (user_id, token, expires_at)
     select user_id, token, now() + interval '1 day' from old`,
    [userId],
  );
  await context.addCookies(cookies);
};

test("a sign-in that runs out leaves them on, and a press leads over the sign-in", async ({
  browser,
}) => {
  const { context, page } = await open(browser);
  const { userId } = await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  const cookies = await context.cookies();

  await runOut(userId);
  // Where public/notifications.js leads to.
  await page.goto("/notifications/open?to=%2Fpool%2Finbox%3Fshow%3Dnotifications");
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await devicesOf(userId)).toBe(1);
  expect(await registrations(page)).toBe(1);

  await signInAgain(userId, context, cookies);
  // Every way to sign in ends here.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/pool\/inbox\?show=notifications$/);
  // The device hangs on the new sign-in, and the one that ran out is gone.
  await expect
    .poll(() =>
      queryMail(
        `select expires_at > now() as "stillOn", push_device.id is not null as "hasDevice"
           from session left join push_device on push_device.session_id = session.id
          where session.user_id = $1`,
        [userId],
      ),
    )
    .toEqual([{ stillOn: true, hasDevice: true }]);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/settings/profile");
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  await expect(card(page).getByText(/^Also on/)).toHaveCount(0);

  // This window stays open for days. A press that only comes back to it is a visit.
  await queryMail(
    "update push_device set seen_at = now() - interval '80 days' where user_id = $1",
    [userId],
  );
  await press(page, "/settings/profile");
  await expect
    .poll(async () => {
      const [row] = await queryMail<{ recent: boolean }>(
        "select seen_at > now() - interval '1 day' as recent from push_device where user_id = $1",
        [userId],
      );
      return row?.recent;
    })
    .toBe(true);

  // Signed in, a press goes straight to its page, and never to another site.
  await page.goto("/notifications/open?to=%2Fsent");
  await expect(page).toHaveURL(/\/sent$/);
  await page.goto("/notifications/open?to=%2F%2Fexample.com%2Fsent");
  await expect(page).toHaveURL(`${E2E_MAIL_BASE_URL}/dashboard`);

  // The sign-in runs out while the page is open. "Sign out" is still a no.
  await page.goto("/settings/profile");
  await runOut(userId);
  await signOut(page);
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await devicesOf(userId)).toBe(0);
  expect(await registrations(page)).toBe(0);
  await context.close();
});

test("a press goes to its page in the window that is open, and asks before a text is lost", async ({
  browser,
}) => {
  const { context, page } = await open(browser, { viewport: { width: 1280, height: 900 } });
  const { userId } = await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();

  // The window was loaded on Home and is on Contacts by now.
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Contacts", exact: true }).first().click();
  await expect(page).toHaveURL(/\/contacts$/);
  await page.evaluate(() => Object.assign(window, { sameWindow: true }));
  await press(page, "/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
  await press(page, "/sent");
  await expect(page).toHaveURL(/\/sent$/);
  expect(context.pages()).toHaveLength(1);

  await page.getByRole("link", { name: "Contacts", exact: true }).first().click();
  await expect(page).toHaveURL(/\/contacts$/);
  // The page before stays in the document, hidden, with such a link of its own.
  await page.locator('a[href="/contacts/new"]').filter({ visible: true }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Mara Example");
  await press(page, "/sent");
  const question = page.getByRole("alertdialog", { name: "Leave this page?" });
  await question.getByRole("button", { name: "Stay here" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Mara Example");
  await press(page, "/sent");
  if (SHOTS) {
    await question.waitFor();
    await page.screenshot({ path: `${SHOTS}/11-question.png` });
  }
  await question.getByRole("button", { name: "Open the other page" }).click();
  await expect(page).toHaveURL(/\/sent$/);
  expect(await page.evaluate(() => "sameWindow" in window)).toBe(true);

  // About this page, without a connection: nothing to read again, so it stays.
  await context.setOffline(true);
  await press(page, "/sent");
  await page.waitForTimeout(1000);
  await expect(page.getByRole("heading", { level: 1, name: "Sent" })).toBeVisible();
  expect(await page.evaluate(() => "sameWindow" in window)).toBe(true);
  await context.setOffline(false);

  // The sign-in runs out while the window is open: over the sign-in, with the page kept.
  await runOut(userId);
  await press(page, "/pool/inbox");
  await expect(page).toHaveURL(/\/sign-in$/);
  const keptPage = async () => {
    const cookies = await context.cookies(`${E2E_MAIL_BASE_URL}/dashboard`);
    const kept = cookies.find(({ name }) => name === "linktrack-notice");
    return kept && decodeURIComponent(kept.value);
  };
  await expect.poll(keptPage).toBe("/pool/inbox");
  await context.close();
});

/** What the open windows say to a press: nothing before their page is ready. */
const answersOf = (context: BrowserContext) =>
  context.serviceWorkers()[0]!.evaluate(async () => {
    type Window = { postMessage: (message: unknown, ports: MessagePort[]) => void };
    const scope = globalThis as unknown as {
      clients: { matchAll: (options: object) => Promise<Window[]> };
    };
    const windows = await scope.clients.matchAll({ includeUncontrolled: true });
    return Promise.all(
      windows.map((one) => {
        const { port1, port2 } = new MessageChannel();
        one.postMessage({ type: "linktrack:ask", path: "/sent" }, [port2]);
        return new Promise<unknown>((resolve) => {
          port1.onmessage = ({ data }) => resolve(data);
          setTimeout(() => resolve(null), 300);
        });
      }),
    );
  });

/**
 * A test cannot press for real, so the browser would refuse both of these. They
 * are written down instead, and as in Chromium a press allows one of them.
 */
async function watchWindows(context: BrowserContext) {
  const [worker] = context.serviceWorkers();
  await worker!.evaluate(() => {
    const scope = globalThis as unknown as {
      steps: string[];
      Clients: { prototype: object };
      WindowClient: { prototype: object };
      addEventListener: (name: string, listener: () => void) => void;
    };
    scope.steps = [];
    let isAllowed = true;
    scope.addEventListener("notificationclick", () => (isAllowed = true));
    const take = (step: string) => {
      scope.steps.push(isAllowed ? step : `refused: ${step}`);
      if (!isAllowed) throw new DOMException("Not allowed.", "InvalidAccessError");
      isAllowed = false;
    };
    const pathOf = (url: string) => new URL(url).pathname + new URL(url).search;
    Object.assign(scope.Clients.prototype, {
      openWindow: async (url: string) => take(`open ${pathOf(url)}`),
    });
    Object.assign(scope.WindowClient.prototype, {
      focus: async function (this: { url: string }) {
        take(`front ${pathOf(this.url)}`);
      },
    });
  });
  /** What happened to windows since the last look. */
  return () =>
    worker!.evaluate(() => {
      const scope = globalThis as unknown as { steps: string[] };
      return scope.steps.splice(0);
    });
}

test("a press passes by a window that does not listen, and opens one when there is no other", async ({
  browser,
}) => {
  const { context, page } = await open(browser);
  await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  const steps = await watchWindows(context);

  // "Page not found" comes with every page, those for recipients too, so nothing in it listens.
  await page.goto("/nowhere");
  await press(page, "/sent");
  await expect.poll(steps).toEqual(["open /notifications/open?to=%2Fsent"]);
  await expect(page).toHaveURL(/\/nowhere$/);

  // The guide stays open too: it listens, and says that it is not a page of the app.
  await page.goto("/guide");
  await expect.poll(() => answersOf(context)).toEqual(["no"]);
  await press(page, "/sent");
  await expect.poll(steps).toEqual(["open /notifications/open?to=%2Fsent"]);
  await expect(page).toHaveURL(/\/guide$/);

  const silent = await context.newPage();
  await silent.goto("/nowhere");
  await page.goto("/contacts");
  await expect.poll(async () => (await answersOf(context)).sort()).toEqual(["here", null]);
  await press(page, "/sent");
  await expect(page).toHaveURL(/\/sent$/);
  expect(await steps()).toEqual(["front /contacts"]);
  await expect(silent).toHaveURL(/\/nowhere$/);
  await silent.close();

  // The one window of an iPhone gets no question, only the page to go to.
  const [worker] = context.serviceWorkers();
  for (const path of ["/guide", "/privacy", "/see-who-listened"]) {
    await page.goto(path);
    await expect.poll(() => answersOf(context), path).toEqual(["no"]);
    await worker!.evaluate(async () => {
      type Window = { postMessage: (message: unknown) => void };
      const scope = globalThis as unknown as {
        clients: { matchAll: (options: object) => Promise<Window[]> };
      };
      for (const one of await scope.clients.matchAll({ includeUncontrolled: true })) {
        one.postMessage({ type: "linktrack:open", path: "/sent" });
      }
    });
    await expect(page, path).toHaveURL(/\/sent$/);
  }
  await context.close();
});

test("the choices save side by side, and a locked button looks it", async ({ browser }) => {
  const { context, page } = await open(browser);
  const { userId } = await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();

  // The server is slow.
  const slow = Promise.withResolvers<void>();
  await page.route("**/settings/profile", async (route) => {
    if (route.request().method() === "POST") await slow.promise;
    await route.continue();
  });
  const choice = (name: string) => card(page).getByRole("checkbox", { name });
  await choice("Plays").click();
  await choice("Downloads").click();
  await expect(choice("Plays")).not.toBeChecked();
  await expect(choice("Downloads")).not.toBeChecked();
  await expect(choice("Comments and replies")).toBeChecked();
  slow.resolve();
  await expect(card(page).getByRole("status")).toHaveText("Saved.");
  const choices = () =>
    queryMail("select plays, answers, downloads from push_preference where user_id = $1", [userId]);
  expect(await choices()).toEqual([{ plays: false, answers: true, downloads: false }]);
  await page.unroute("**/settings/profile");

  const slowTest = Promise.withResolvers<void>();
  await page.route("**/settings/profile", async (route) => {
    if (route.request().method() === "POST") await slowTest.promise;
    await route.continue();
  });
  await button(page, "Send a test").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Send a test")).toBeDisabled();
  await expect(button(page, "Send a test")).toHaveCSS("opacity", "0.5");
  await expect(button(page, "Send a test")).toBeFocused();
  slowTest.resolve();
  await expect(card(page).getByRole("status")).toHaveText(/^Sent\./);
  await expect(button(page, "Send a test")).toBeEnabled();
  await context.close();
});

test("another person who signs in there ends the first one's notifications", async ({
  browser,
}) => {
  const { context, page } = await open(browser);
  const first = await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  await runOut(first.userId);

  const second = await artist(page);
  await expect.poll(() => devicesOf(first.userId)).toBe(0);
  await expect.poll(() => registrations(page)).toBe(0);
  await page.goto("/settings/profile");
  await expect(card(page).getByText("Off for this device.")).toBeVisible();
  expect(await devicesOf(second.userId)).toBe(0);

  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  expect(await devicesOf(second.userId)).toBe(1);
  expect(await devicesOf(first.userId)).toBe(0);
  await context.close();
});

test("other devices can be turned off from here", async ({ browser }) => {
  const { context, page } = await open(browser);
  const { userId } = await artist(page);
  const { subscription } = service.newDevice();
  await queryMail(
    `with phone as (
       insert into session (user_id, token, expires_at)
       values ($1::uuid, $2, now() + interval '1 day') returning id
     )
     insert into push_device (user_id, session_id, endpoint, p256dh, auth)
     select $1::uuid, phone.id, $2, $3, $4 from phone`,
    [userId, subscription.endpoint, subscription.p256dh, subscription.auth],
  );
  await page.goto("/settings/profile");
  await expect(card(page).getByText("Also on for 1 other device.")).toBeVisible();
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  await shot(page, "3-on-with-others");
  if (SHOTS) {
    await queryMail(`update "user" set app_theme = 'daylight' where id = $1`, [userId]);
    await page.reload();
    await expect(card(page).getByText("On for this device.")).toBeVisible();
    await shot(page, "3-light");
  }
  await button(page, "Turn off on all devices").click();
  await expect(card(page).getByRole("status")).toHaveText("Turned off on all devices.");
  expect(await devicesOf(userId)).toBe(0);
  await context.close();
});

test("a browser that is gone, and one that lost its address, say so", async ({ browser }) => {
  const { context, device, page } = await open(browser);
  const { userId } = await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  // Somebody cleared the browser's data, and turns them on again.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(card(page).getByText("Off for this device.")).toBeVisible();
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();

  service.answer(device.path, 410);
  await button(page, "Send a test").click();
  await expect(card(page).getByRole("status")).toHaveText(/does not take notifications any more/);
  await expect(card(page).getByText("Off for this device.")).toBeVisible();
  expect(await devicesOf(userId)).toBe(0);
  await context.close();
});

test("a no is taken as a no, with the way back", async ({ browser }) => {
  const { context, page } = await open(browser);
  await context.addInitScript(() => {
    let permission = "default";
    Object.defineProperty(Notification, "permission", { get: () => permission });
    Notification.requestPermission = async () => (permission = "denied") as NotificationPermission;
  });
  const { userId } = await artist(page);
  await page.goto("/settings/profile");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("Your browser blocks notifications")).toBeVisible();
  await expect(card(page).getByText(/Open the settings for this site/)).toBeVisible();
  await expect(card(page).getByRole("button")).toHaveCount(0);
  expect(await registrations(page)).toBe(0);
  expect(await devicesOf(userId)).toBe(0);
  await shot(page, "4-blocked");
  await fitsPhone(page);
  await context.close();
});

test("an iPhone gets the way over the icon", async ({ browser }) => {
  const { context, page } = await open(browser, {
    userAgent: IPHONE,
    hasTouch: true,
    isMobile: true,
  });
  // Safari has no such thing outside the icon.
  await context.addInitScript(() => Reflect.deleteProperty(window, "PushManager"));
  await artist(page);
  await page.goto("/settings/profile");
  await expect(card(page).getByText(/work from the LinkTrack icon/)).toBeVisible();
  await expect(card(page).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add to Home Screen" })).toHaveCount(1);
  await shot(page, "5-iphone-account");
  await context.close();
});

test("old iPhones and browsers without notifications say so", async ({ browser }) => {
  for (const [userAgent, text, name] of [
    [IPHONE.replace("18_2", "16_1"), /needs iOS 16\.4/, "6-old-iphone"],
    [undefined, /cannot show notifications from a website/, "7-not-here"],
  ] as const) {
    const { context, page } = await open(browser, userAgent ? { userAgent } : {});
    await context.addInitScript(() => Reflect.deleteProperty(window, "PushManager"));
    await artist(page);
    await page.goto("/settings/profile");
    await expect(card(page).getByText(text)).toBeVisible();
    await expect(card(page).getByRole("button")).toHaveCount(0);
    await shot(page, name);
    await context.close();
  }
});

test("a listener has the switches in the pool, for the pools only", async ({ browser }) => {
  const { context, page } = await open(browser);
  const userId = await becomeListener(page, "Mara Voss");
  await page.goto("/pool/settings");
  await button(page, "Turn on notifications").click();
  await expect(card(page).getByText("On for this device.")).toBeVisible();
  await expect(card(page).getByRole("checkbox")).toHaveCount(2);
  await expect(card(page).getByRole("checkbox", { name: "Inbox" })).toBeChecked();
  await expect(card(page).getByRole("checkbox", { name: "Private pools" })).toBeChecked();
  await shot(page, "8-listener-on");
  await fitsPhone(page);
  if (SHOTS) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${SHOTS}/9-pool-settings-computer.png`, fullPage: true });
  }
  await signOut(page);
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await devicesOf(userId)).toBe(0);
  expect(await registrations(page)).toBe(0);
  await context.close();
});

test("a listener with an iPhone gets the button for the icon right there", async ({ browser }) => {
  const { context, page } = await open(browser, {
    userAgent: IPHONE,
    hasTouch: true,
    isMobile: true,
  });
  await context.addInitScript(() => Reflect.deleteProperty(window, "PushManager"));
  await becomeListener(page, "Sanne Example");
  await page.goto("/pool/settings");
  await shot(page, "10-iphone-pool");
  await button(page, "Add to Home Screen").click();
  await expect(page.getByRole("dialog", { name: "Add to your Home Screen" })).toBeVisible();
  await context.close();
});
