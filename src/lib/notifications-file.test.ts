import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(
  fileURLToPath(new URL("../../public/notifications.js", import.meta.url)),
  "utf8",
);
const ORIGIN = "https://linktrack.example.com";

type Listener = (event: Record<string, unknown>) => void;

interface Window {
  /** The address it was loaded with. Where somebody went since, a worker cannot see. */
  loaded: string;
  focused?: boolean;
  visible?: boolean;
  /** What its page says to the question. Nothing: it does not listen, or is asleep. */
  says?: "there" | "here" | "no" | null;
  /** The browser does not let us bring it to the front. */
  noFocus?: boolean;
}

/** Runs the file as a browser would, with these windows open. */
function start(open: Window[] = [], userAgent = "Mozilla/5.0 (Macintosh) Chrome/131.0.0.0") {
  const listeners = new Map<string, Listener>();
  const showNotification = vi.fn(async () => undefined);
  // One press lets a worker bring one window to the front, or open one. Not both.
  let mayOpen = false;
  const usePress = () => {
    if (!mayOpen) throw new Error("not allowed to open or focus a window");
    mayOpen = false;
  };
  const opened: string[] = [];
  const openWindow = vi.fn(async (url: string) => {
    usePress();
    opened.push(url);
  });
  const windows = open.map(({ loaded, focused, visible, says = "here", noFocus }) => ({
    url: `${ORIGIN}${loaded}`,
    focused: focused ?? false,
    visibilityState: visible ? "visible" : "hidden",
    focus: vi.fn(async () => {
      usePress();
      if (noFocus) throw new Error("not allowed");
    }),
    postMessage: vi.fn((message: { type: string; path: string }, [port]: MessagePort[] = []) => {
      if (message.type === "linktrack:ask" && says) port!.postMessage(says);
    }),
  }));
  const self = {
    location: new URL(`${ORIGIN}/notifications.js`),
    navigator: { userAgent },
    registration: { showNotification },
    clients: { matchAll: async () => windows, openWindow },
    addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
  };
  runInNewContext(source, { self, URL, MessageChannel, setTimeout });
  const fire = async (name: string, event: Record<string, unknown>) => {
    let work: unknown;
    listeners.get(name)!({ ...event, waitUntil: (promise: unknown) => (work = promise) });
    await work;
  };
  const press = async (path: unknown) => {
    const close = vi.fn();
    mayOpen = true;
    await fire("notificationclick", { notification: { close, data: { path } } });
    expect(close).toHaveBeenCalledOnce();
  };
  /** The page that each window was sent to, if any. */
  const went = () =>
    windows.map(
      ({ postMessage }) =>
        postMessage.mock.calls.find(([{ type }]) => type === "linktrack:open")?.[0].path,
    );
  const toFront = () => windows.map(({ focus }) => focus.mock.calls.length > 0);
  return { listeners, showNotification, opened, windows, went, toFront, fire, press };
}
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15";

describe("public/notifications.js", () => {
  it("shows and opens, and never touches a request", () => {
    expect([...start().listeners.keys()]).toEqual(["push", "notificationclick"]);
    expect(source).not.toMatch(/caches|importScripts|fetch\(/);
  });

  it("shows what the server sent, one for each kind", async () => {
    const { fire, showNotification } = start();
    const message = { kind: "plays", title: "2 people", body: "Press.", path: "/dashboard" };
    await fire("push", { data: { json: () => message } });
    expect(showNotification).toHaveBeenCalledWith("2 people", {
      body: "Press.",
      icon: "/icon2",
      tag: "plays",
      data: { path: "/dashboard" },
    });
  });

  it("shows something also when the message cannot be read", async () => {
    const unreadable = () => {
      throw new SyntaxError();
    };
    for (const data of [null, { json: unreadable }, { json: () => null }, { json: () => ({}) }]) {
      const { fire, showNotification } = start();
      await fire("push", { data });
      expect(showNotification).toHaveBeenCalledWith("LinkTrack", expect.anything());
    }
  });

  const NEW_WINDOW = `${ORIGIN}/notifications/open?to=%2Fsent`;

  it("opens the page of the message where no window is open", async () => {
    const { press, opened } = start();
    await press("/pool/inbox?show=notifications");
    expect(opened).toEqual([
      `${ORIGIN}/notifications/open?to=%2Fpool%2Finbox%3Fshow%3Dnotifications`,
    ]);
  });

  it("sends an open window there, wherever it is by now", async () => {
    // The icon was opened on Home. Somebody went on to another page since, and
    // this press is about Home: only the page itself knows that it is not there.
    for (const path of ["/dashboard", "/pool/inbox"]) {
      const { press, opened, went, toFront } = start([{ loaded: "/dashboard" }]);
      await press(path);
      expect(toFront()).toEqual([true]);
      expect(went()).toEqual([path]);
      expect(opened).toEqual([]);
    }
  });

  it("takes the window that shows the page, or the one in front, or one that can be seen", async () => {
    const hidden: Window = { loaded: "/sent" };
    const seen: Window = { loaded: "/tracks", visible: true };
    const front: Window = { loaded: "/contacts", focused: true, visible: true };
    const there: Window = { loaded: "/dashboard", says: "there" };
    for (const [open, chosen] of [
      [[hidden, seen, front, there], 3],
      [[hidden, seen, front], 2],
      [[hidden, seen], 1],
      [[there, { ...front, says: "there" }], 1],
    ] as [Window[], number][]) {
      const { press, went, toFront, opened } = start(open);
      await press("/sent");
      expect(went()).toEqual(open.map((_, index) => (index === chosen ? "/sent" : undefined)));
      expect(toFront()).toEqual(open.map((_, index) => index === chosen));
      expect(opened).toEqual([]);
    }
  });

  it("sends it there also when the browser does not bring it to the front", async () => {
    const { press, went } = start([{ loaded: "/tracks", noFocus: true }]);
    await press("/sent");
    expect(went()).toEqual(["/sent"]);
  });

  it("passes by a window that does not answer, and brings it nowhere", async () => {
    // Asleep, or a page without a listener. It is in front, so it would be first.
    const silent: Window = { loaded: "/nowhere", focused: true, says: null };
    const two = start([silent, { loaded: "/tracks" }]);
    await two.press("/sent");
    expect(two.went()).toEqual([undefined, "/sent"]);
    expect(two.toFront()).toEqual([false, true]);
    const alone = start([silent]);
    await alone.press("/sent");
    expect(alone.toFront()).toEqual([false]);
    expect(alone.opened).toEqual([NEW_WINDOW]);
  });

  it("opens a window beside the guide, and beside a listening page, which it never asks", async () => {
    const guide = start([{ loaded: "/guide", says: "no" }]);
    await guide.press("/sent");
    expect(guide.went()).toEqual([undefined]);
    expect(guide.opened).toEqual([NEW_WINDOW]);
    const listening = start([{ loaded: "/l/abc", focused: true }, { loaded: "/c/abc" }]);
    await listening.press("/sent");
    for (const { postMessage } of listening.windows) expect(postMessage).not.toHaveBeenCalled();
    expect(listening.opened).toEqual([NEW_WINDOW]);
  });

  it("sends the one window of an iPhone there without a question, because it may wake up late", async () => {
    for (const says of ["no", null] as const) {
      const { press, opened, went, toFront } = start([{ loaded: "/guide", says }], IPHONE);
      await press("/sent");
      expect(toFront()).toEqual([true]);
      expect(went()).toEqual(["/sent"]);
      expect(opened).toEqual([]);
    }
  });

  it("opens Home for anything that is not a page of LinkTrack", async () => {
    for (const path of [
      "https://evil.example.com/",
      "//evil.example.com/dashboard",
      "javascript:alert(1)",
      "data:text/html,hello",
      "https://[",
      undefined,
    ]) {
      const { press, opened } = start();
      await press(path);
      expect(opened).toEqual([`${ORIGIN}/notifications/open?to=%2Fdashboard`]);
    }
  });
});
