import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserIsReachable,
  notificationsHere,
  stopNotifications,
  tellVisit,
  turnOnNotifications,
} from "./phone-notifications";

const iphone = (version: string, rest = "Version/18.2 Mobile/15E148 Safari/604.1") =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS ${version} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${rest}`;
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";

const here = (
  userAgent: string,
  rest: Partial<Parameters<typeof notificationsHere>[0]> = {},
): string =>
  notificationsHere({
    userAgent,
    maxTouchPoints: 5,
    standalone: false,
    supported: true,
    permission: "default",
    ...rest,
  });

describe("notificationsHere", () => {
  it("is ready in browsers that show them, and on the icon of an iPhone", () => {
    expect(here(ANDROID)).toBe("ready");
    expect(here(MAC, { maxTouchPoints: 0 })).toBe("ready");
    expect(here(iphone("18_2"), { standalone: true })).toBe("ready");
  });

  it("asks for the icon on an iPhone or iPad", () => {
    expect(here(iphone("16_4"), { supported: false })).toBe("needsIcon");
    expect(here(iphone("18_2", "CriOS/131.0 Mobile/15E148 Safari/604.1"))).toBe("needsIcon");
    // An iPad that asks for desktop sites.
    expect(here(MAC, { supported: false })).toBe("needsIcon");
  });

  it("asks for a newer iOS where the icon would not help", () => {
    expect(here(iphone("16_3"), { supported: false })).toBe("needsUpdate");
    expect(here(iphone("15_8"), { supported: false })).toBe("needsUpdate");
    expect(here(iphone("16_3"), { supported: false, standalone: true })).toBe("needsUpdate");
  });

  it("knows a no, and browsers without them", () => {
    expect(here(ANDROID, { permission: "denied" })).toBe("blocked");
    expect(here(ANDROID, { supported: false })).toBe("notHere");
    // Inside the Instagram app nobody can add an icon.
    expect(here(iphone("18_2", "Mobile/15E148 Instagram 360.0"), { supported: false })).toBe(
      "notHere",
    );
  });
});

/** One after another for each name, in every tab of the browser. */
function fakeLocks() {
  const lines = new Map<string, Promise<unknown>>();
  return {
    request: (name: string, work: () => Promise<unknown>) => {
      const turn = (lines.get(name) ?? Promise.resolve()).then(work);
      lines.set(
        name,
        turn.catch(() => undefined),
      );
      return turn;
    },
  };
}

/** A browser with one subscription at most. */
function fakeBrowser({
  answer = "granted" as NotificationPermission,
  locks = undefined as ReturnType<typeof fakeLocks> | undefined,
} = {}) {
  const steps: string[] = [];
  let subscription: ReturnType<typeof subscriptionWith> | null = null;
  let registered = false;
  let addresses = 0;
  const ends = { at: null as number | null };
  const subscriptionWith = (key: Uint8Array, endpoint: string) => ({
    options: { applicationServerKey: Uint8Array.from(key).buffer },
    expirationTime: ends.at,
    toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: async () => {
      steps.push("unsubscribe");
      subscription = null;
      return true;
    },
  });
  const shown = { close: vi.fn(), count: 1 };
  shown.close.mockImplementation(() => (shown.count = 0));
  const registration = {
    getNotifications: async () => Array.from({ length: shown.count }, () => shown),
    active: { scriptURL: "https://linktrack.example.com/notifications.js" },
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async (options: { applicationServerKey: Uint8Array }) => {
        steps.push("subscribe");
        addresses += 1;
        const endpoint = `https://push.example.com/${addresses}`;
        return (subscription = subscriptionWith(options.applicationServerKey, endpoint));
      },
    },
    unregister: async () => {
      steps.push("unregister");
      registered = false;
      return true;
    },
  };
  const serviceWorker = {
    register: vi.fn(async () => {
      steps.push("register");
      registered = true;
      return registration;
    }),
    ready: Promise.resolve(registration),
    getRegistration: async () => (registered ? registration : undefined),
  };
  const notification = {
    permission: "default" as NotificationPermission,
    requestPermission: async () => {
      steps.push("ask");
      return (notification.permission = answer);
    },
  };
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  const server = vi.fn(async (_path: string, { method }: RequestInit) =>
    method === "DELETE"
      ? new Response(null, { status: 204 })
      : Response.json({ visit: "kept", signedIn: true }),
  );
  vi.stubGlobal("fetch", server);
  vi.stubGlobal("navigator", { serviceWorker, locks });
  vi.stubGlobal("window", { PushManager: class {}, Notification: notification });
  vi.stubGlobal("Notification", notification);
  const changeAddress = (endpoint: string) => {
    subscription = subscriptionWith(Buffer.from(KEY, "base64url"), endpoint);
  };
  return { steps, serviceWorker, registration, server, shown, ends, changeAddress };
}
const KEY = Buffer.alloc(65, 7).toString("base64url");
const OTHER_KEY = Buffer.alloc(65, 9).toString("base64url");

describe("turning them on and off", () => {
  let browser: ReturnType<typeof fakeBrowser>;
  beforeEach(() => {
    browser = fakeBrowser();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks in the press itself, before anything else", async () => {
    const outcome = turnOnNotifications(KEY, async () => true);
    // Nothing was waited for so far.
    expect(browser.steps).toEqual(["ask"]);
    expect(await outcome).toBe("on");
    expect(browser.steps).toEqual(["ask", "register", "subscribe"]);
    expect(browser.serviceWorker.register).toHaveBeenCalledWith("/notifications.js", {
      scope: "/",
      updateViaCache: "none",
    });
    expect(await browserIsReachable()).toBe(true);
  });

  it("tells the server the address, and keeps one that is there already", async () => {
    const save = vi.fn(async () => true);
    await turnOnNotifications(KEY, save);
    await turnOnNotifications(KEY, save);
    expect(browser.steps.filter((step) => step === "subscribe")).toHaveLength(1);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledWith({
      endpoint: "https://push.example.com/1",
      p256dh: "p",
      auth: "a",
    });
    // The server has another key now.
    await turnOnNotifications(OTHER_KEY, save);
    expect(browser.steps.slice(-2)).toEqual(["unsubscribe", "subscribe"]);
  });

  it("leaves nothing in the browser after a no, or when the server did not take it", async () => {
    browser = fakeBrowser({ answer: "denied" });
    expect(await turnOnNotifications(KEY, async () => true)).toBe("notAllowed");
    expect(browser.steps).toEqual(["ask"]);

    browser = fakeBrowser();
    expect(await turnOnNotifications(KEY, async () => false)).toBe("failed");
    expect(browser.steps.slice(-2)).toEqual(["unsubscribe", "unregister"]);
    expect(
      await turnOnNotifications(KEY, async () => {
        throw new Error("offline");
      }),
    ).toBe("failed");
    expect(await browserIsReachable()).toBe(false);
  });

  it("stops for good, and does nothing where they were never on", async () => {
    await stopNotifications();
    expect(browser.steps).toEqual([]);
    await turnOnNotifications(KEY, async () => true);
    await stopNotifications();
    expect(browser.steps.slice(-2)).toEqual(["unsubscribe", "unregister"]);
    vi.stubGlobal("navigator", {});
    await expect(stopNotifications()).resolves.toBeUndefined();
  });

  it("tells the server the address when it stops, which knows no sign-in any more", async () => {
    await turnOnNotifications(KEY, async () => true);
    browser.server.mockRejectedValueOnce(new Error("offline"));
    await stopNotifications();
    expect(browser.server).toHaveBeenCalledExactlyOnceWith("/notifications/browser", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: "https://push.example.com/1" }),
      keepalive: true,
      signal: expect.any(AbortSignal) as AbortSignal,
    });
    // Offline or not, this browser gives its address back and clears the screen.
    expect(browser.steps.slice(-2)).toEqual(["unsubscribe", "unregister"]);
    expect(browser.shown.close).toHaveBeenCalledOnce();
  });

  it("holds nobody up when the browser does not answer, or fails", async () => {
    vi.useFakeTimers();
    try {
      browser.serviceWorker.getRegistration = () => new Promise(() => undefined);
      let done = false;
      const stopped = stopNotifications().then(() => (done = true));
      await vi.advanceTimersByTimeAsync(1900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      await stopped;
      browser.serviceWorker.getRegistration = async () => {
        throw new Error("no");
      };
      await expect(stopNotifications()).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("LinkTrack is in front of somebody", () => {
  const [OLD, NEW] = ["https://push.example.com/1", "https://push.example.com/2"];
  const MINUTE = 60_000;
  const DAY = 24 * 60 * MINUTE;
  const now = Date.parse("2026-12-31T08:00:00Z");
  let browser: ReturnType<typeof fakeBrowser>;
  beforeEach(() => {
    browser = fakeBrowser();
    browser.shown.count = 0;
  });
  afterEach(() => vi.unstubAllGlobals());
  const says = (visit: string, signedIn = true) =>
    browser.server.mockResolvedValueOnce(Response.json({ visit, signedIn }));
  const turnOn = () => turnOnNotifications(KEY, async () => true);
  const nothing = { changed: false, signedIn: null };
  /** What the server was told, in order. */
  const told = () =>
    browser.server.mock.calls.map(([, { method, body }]) => ({
      method,
      ...(JSON.parse(String(body)) as object),
    }));

  it("asks nothing where they are not on", async () => {
    expect(await tellVisit("session-1", { now, pressed: true })).toEqual(nothing);
    expect(browser.server).not.toHaveBeenCalled();
  });

  it("tells the server every ten minutes at most, and at each sign-in", async () => {
    await turnOn();
    const asks = async (who: string | null, at: number) => {
      const before = browser.server.mock.calls.length;
      await tellVisit(who, { now: at });
      return browser.server.mock.calls.length > before;
    };
    expect(await asks("session-1", now)).toBe(true);
    expect(await asks("session-1", now + 9 * MINUTE)).toBe(false);
    expect(await asks("session-1", now + 10 * MINUTE)).toBe(true);
    expect(await asks(null, now + 11 * MINUTE)).toBe(true);
    expect(await asks("session-2", now + 12 * MINUTE)).toBe(true);
    // Two events of the browser at once are one visit.
    await Promise.all([asks("session-2", now + 30 * MINUTE), asks("session-2", now + 30 * MINUTE)]);
    expect(browser.server).toHaveBeenCalledTimes(5);
  });

  it("takes the notifications off the screen, and then says so at once", async () => {
    await turnOn();
    await tellVisit("session-1", { now });
    browser.shown.count = 2;
    // On the sign-in page nobody has seen what they are about.
    await tellVisit(null, { now });
    expect(browser.shown.close).not.toHaveBeenCalled();
    await tellVisit("session-1", { now: now + MINUTE });
    expect(browser.shown.close).toHaveBeenCalledTimes(2);
    expect(browser.server).toHaveBeenCalledTimes(3);
  });

  it("leaves one on the screen that comes while the server is still asked", async () => {
    await turnOn();
    const answer = Promise.withResolvers<Response>();
    browser.server.mockReturnValueOnce(answer.promise);
    // The window comes to the front, which is two events in some browsers.
    const visits = [tellVisit("session-1", { now }), tellVisit("session-1", { now })];
    await vi.waitFor(() => expect(browser.server).toHaveBeenCalledOnce());
    browser.shown.count = 1;
    answer.resolve(Response.json({ visit: "kept", signedIn: true }));
    await Promise.all(visits);
    expect(browser.shown.close).not.toHaveBeenCalled();
    expect(browser.server).toHaveBeenCalledOnce();
  });

  it("says after a press who is signed in, however short ago it asked", async () => {
    await turnOn();
    await tellVisit("session-1", { now });
    says("kept", false);
    expect(await tellVisit("session-1", { now, pressed: true })).toEqual({
      changed: false,
      signedIn: false,
    });
  });

  it("says when the same person signed in again", async () => {
    await turnOn();
    says("signedInAgain");
    expect(await tellVisit("session-2", { now })).toEqual({ changed: true, signedIn: true });
  });

  it("gives the address back when they ended, or were of somebody else", async () => {
    await turnOn();
    says("ended");
    expect((await tellVisit("session-2", { now })).changed).toBe(true);
    expect(browser.steps.slice(-2)).toEqual(["unsubscribe", "unregister"]);
    expect(await browserIsReachable()).toBe(false);
  });

  it("tries again on the next page when the server had no answer", async () => {
    await turnOn();
    browser.server.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await tellVisit("session-1", { now })).toEqual(nothing);
    browser.server.mockRejectedValueOnce(new Error("offline"));
    await expect(tellVisit("session-1", { now })).rejects.toThrow("offline");
    await tellVisit("session-1", { now });
    expect(browser.server).toHaveBeenCalledTimes(3);
  });

  it("tells of an address that the browser took by itself", async () => {
    await turnOn();
    browser.changeAddress("https://push.example.com/other");
    await tellVisit("session-1", { now });
    await tellVisit("session-1", { now: now + DAY });
    const endpoint = "https://push.example.com/other";
    expect(told()).toEqual([
      { method: "POST", endpoint: OLD },
      { method: "POST", endpoint: OLD, renewed: { endpoint, p256dh: "p", auth: "a" } },
      { method: "POST", endpoint },
    ]);
  });

  describe("and its address ends soon", () => {
    const renewed = { endpoint: NEW, p256dh: "p", auth: "a" };
    beforeEach(async () => {
      browser.ends.at = now + 13 * DAY;
      await turnOn();
      browser.ends.at = now + 30 * DAY;
    });

    it("gets another one with the same key, once", async () => {
      // Only somebody who is signed in can change it on the server.
      says("kept", false);
      await tellVisit(null, { now });
      await tellVisit("session-1", { now });
      await tellVisit("session-1", { now: now + DAY });
      expect(told()).toEqual([
        { method: "POST", endpoint: OLD },
        { method: "POST", endpoint: OLD },
        { method: "POST", endpoint: OLD, renewed },
        { method: "POST", endpoint: NEW },
      ]);
      expect(browser.steps.slice(-2)).toEqual(["unsubscribe", "subscribe"]);
      const save = vi.fn(async () => true);
      await turnOnNotifications(KEY, save);
      // The same key: it is not made again.
      expect(save).toHaveBeenCalledWith(renewed);
    });

    it("keeps the old one when nobody is signed in any more, or without a connection", async () => {
      // This window does not know yet that the sign-in ran out.
      says("kept", false);
      await tellVisit("session-1", { now });
      browser.server.mockRejectedValueOnce(new Error("offline"));
      await expect(tellVisit("session-1", { now: now + DAY })).rejects.toThrow("offline");
      browser.server.mockResolvedValueOnce(new Response(null, { status: 500 }));
      await tellVisit("session-1", { now: now + DAY });
      expect(browser.steps).not.toContain("unsubscribe");
      expect(told()).toEqual(Array.from({ length: 3 }, () => ({ method: "POST", endpoint: OLD })));
    });

    it("has one again on the next visit, when the company was not there in between", async () => {
      const { subscribe } = browser.registration.pushManager;
      browser.registration.pushManager.subscribe = async () => {
        throw new Error("offline");
      };
      // The page hears who is signed in all the same.
      expect(await tellVisit("session-1", { now })).toEqual({ changed: false, signedIn: true });
      expect(await browserIsReachable()).toBe(false);
      browser.registration.pushManager.subscribe = subscribe;
      // At once, and not after ten minutes.
      await tellVisit("session-1", { now: now + 1 });
      expect(await browserIsReachable()).toBe(true);
      await tellVisit("session-1", { now: now + 2 });
      await tellVisit("session-1", { now: now + DAY });
      expect(told()).toEqual([
        { method: "POST", endpoint: OLD },
        { method: "POST", endpoint: OLD },
        { method: "POST", endpoint: OLD, renewed },
        { method: "POST", endpoint: NEW },
      ]);
    });

    it("sends the new one again when the server did not take it", async () => {
      const plain = { method: "POST", endpoint: OLD };
      says("kept");
      browser.server.mockRejectedValueOnce(new Error("offline"));
      expect((await tellVisit("session-1", { now })).signedIn).toBe(true);
      says("kept");
      says("kept", false);
      await tellVisit("session-1", { now: now + 1 });
      await tellVisit("session-1", { now: now + 2 });
      const both = [plain, { ...plain, renewed }];
      expect(told()).toEqual([...both, ...both, ...both]);
      expect(browser.steps.filter((step) => step === "subscribe")).toHaveLength(2);
    });

    it("ends both when somebody signs out in between", async () => {
      says("kept");
      browser.server.mockResolvedValueOnce(new Response(null, { status: 500 }));
      await tellVisit("session-1", { now });
      browser.server.mockClear();
      await stopNotifications();
      expect(told()).toEqual([
        { method: "DELETE", endpoint: OLD },
        { method: "DELETE", endpoint: NEW },
      ]);
    });
  });

  // A press starts a visit, and so does the window that comes to the front with it.
  describe.each(["two tabs", "a browser without locks"])("twice at once, in %s", (where) => {
    const tabs = where === "two tabs";
    /** The device as the server has it: an address that it does not know has ended. */
    let stored: string[];
    beforeEach(() => {
      browser = fakeBrowser({ locks: tabs ? fakeLocks() : undefined });
      browser.shown.count = 0;
      stored = [OLD];
      browser.server.mockImplementation(async (_path, { method, body }) => {
        const { endpoint, renewed } = JSON.parse(String(body)) as {
          endpoint: string;
          renewed?: { endpoint: string };
        };
        const isKnown = stored.includes(endpoint);
        if (method === "DELETE") stored = stored.filter((one) => one !== endpoint);
        else if (isKnown && renewed) stored = [renewed.endpoint];
        return method === "DELETE"
          ? new Response(null, { status: 204 })
          : Response.json({ visit: isKnown ? "kept" : "ended", signedIn: true });
      });
    });
    /** Another tab has the same file of its own. */
    const secondTab = async () => {
      if (!tabs) return tellVisit;
      vi.resetModules();
      return (await import("./phone-notifications")).tellVisit;
    };

    it("gets one new address, and the device goes on", async () => {
      browser.ends.at = now + 13 * DAY;
      await turnOn();
      browser.ends.at = now + 30 * DAY;
      const tellAlso = await secondTab();
      const visits = await Promise.all([
        tellVisit("session-1", { now }),
        tellAlso("session-1", { now, pressed: true }),
      ]);
      expect(visits).toEqual(Array.from({ length: 2 }, () => ({ changed: false, signedIn: true })));
      expect(stored).toEqual([NEW]);
      expect(browser.steps.slice(3)).toEqual(["unsubscribe", "subscribe"]);
      expect(await browserIsReachable()).toBe(true);
    });

    it("does not end a device that is being turned on", async () => {
      stored = [];
      const tellAlso = await secondTab();
      const saving = Promise.withResolvers<void>();
      const turning = turnOnNotifications(KEY, async ({ endpoint }) => {
        await saving.promise;
        stored.push(endpoint);
        return true;
      });
      await vi.waitFor(() => expect(browser.steps).toContain("subscribe"));
      // The question of the browser closes, and the window is in front again.
      const visit = tellAlso("session-1", { now });
      await new Promise((resolve) => setTimeout(resolve, 20));
      saving.resolve();
      expect(await turning).toBe("on");
      expect(await visit).toEqual({ changed: false, signedIn: true });
      expect(await browserIsReachable()).toBe(true);
    });
  });

  it("holds no press up behind a visit that does not end", async () => {
    await turnOn();
    vi.useFakeTimers();
    try {
      browser.server.mockReturnValueOnce(new Promise(() => undefined));
      void tellVisit("session-1", { now });
      const pressed = tellVisit("session-1", { now, pressed: true });
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pressed).toEqual(nothing);
    } finally {
      vi.useRealTimers();
    }
  });
});
