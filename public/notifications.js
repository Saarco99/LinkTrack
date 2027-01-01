/*
 * The part of LinkTrack that a browser keeps to show notifications while no
 * page is open (docs/adr/0009). Only src/lib/phone-notifications.ts registers
 * it, after somebody turned notifications on.
 *
 * It does two things: show, and open. Nothing here answers a request or keeps
 * a page, so it can never show an old version of LinkTrack.
 */

const HOME = "/dashboard";

/** What the server sent (services/phone-sender.ts). */
function messageOf(event) {
  try {
    const { title, body, kind, path } = event.data.json();
    if (typeof title === "string" && typeof body === "string") return { title, body, kind, path };
  } catch {
    // Unreadable. The notification below is shown all the same: a browser
    // takes the permission back when a message shows nothing.
  }
  return { title: "LinkTrack", body: "", kind: "other", path: HOME };
}

/** A page of LinkTrack, and never of another site, whatever the message says. */
function pageOf(path) {
  const { origin } = self.location;
  if (typeof path !== "string") return HOME;
  try {
    const url = new URL(path, origin);
    return url.origin === origin ? url.pathname + url.search : HOME;
  } catch {
    return HOME;
  }
}

/** Pages for the people who get music. They have nothing of the app in them. */
const FOR_RECIPIENTS = /^\/[lcr]\//;

/**
 * An icon on an iPhone has one window, and opening a page in it would take away
 * what somebody is writing there. It sleeps in the background, so it is not
 * asked: the message waits until it wakes up.
 */
const HAS_ONE_WINDOW = /iPhone|iPad/.test(self.navigator.userAgent);

/** A browser lets us open a window only shortly after the press. */
const PATIENCE_MS = 700;

/**
 * Asks an open window whether it goes there. "there": it shows that page
 * already. "here": it goes. "no": its page is not one of the app. Null: nothing
 * in it listens, or it is asleep.
 */
async function ask(one, path) {
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise((resolve) => {
    port1.onmessage = ({ data }) => resolve(data);
    setTimeout(() => resolve(null), PATIENCE_MS);
  });
  one.postMessage({ type: "linktrack:ask", path }, [port2]);
  const said = await answer;
  port1.close();
  return said;
}

/** Every window is asked at once: the first silent one says nothing about the others. */
async function whoGoes(windows, path) {
  const answers = await Promise.all(windows.map((one) => ask(one, path)));
  const that = (answer) => windows.filter((_, index) => answers[index] === answer);
  const there = that("there");
  return there.length > 0 ? there : that("here");
}

/**
 * The address of a window is the one it was loaded with, and not where somebody
 * went in LinkTrack since. Only the page knows where it is, whether something is
 * written in it and whether the sign-in still counts, so it goes there itself
 * (components/notifications/use-visit.ts).
 *
 * A press allows one thing in Chromium: one window to the front, or a new one.
 * So nothing comes to the front before it is known that it goes.
 */
async function openPage(path) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const ours = windows.filter((one) => !FOR_RECIPIENTS.test(new URL(one.url).pathname));
  const going = HAS_ONE_WINDOW ? ours : await whoGoes(ours, path);
  const one =
    going.find(({ focused }) => focused) ??
    going.find(({ visibilityState }) => visibilityState === "visible") ??
    going[0];
  if (one) {
    // It is in front already, or the browser says no: the message counts.
    await one.focus().catch(() => undefined);
    one.postMessage({ type: "linktrack:open", path });
    return;
  }
  // The way there goes over the sign-in when that ran out (app/notifications/open).
  const to = encodeURIComponent(path);
  await self.clients.openWindow(new URL(`/notifications/open?to=${to}`, self.location).href);
}

self.addEventListener("push", (event) => {
  const { title, body, kind, path } = messageOf(event);
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon2",
      // The newer one of a kind takes the place of the older one, without a sound.
      tag: String(kind),
      data: { path },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openPage(pageOf(event.notification.data?.path)));
});
