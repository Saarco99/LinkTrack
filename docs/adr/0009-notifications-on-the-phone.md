# ADR-0009: Notifications on the phone go through the browser's company

- **Status:** Accepted
- **Date:** 2026-12-31; section 2 changed and section 8 added 2027-01-01 (#394, #395)
- **Deciders:** maintainer

## Context

LinkTrack knows when somebody plays a track, answers or downloads, and tells it only to people who look. An email once a day exists. An app in the App Store is planned (#329) and is months away, while an icon on the home screen exists already, and since iOS 16.4 such an icon may show notifications on a locked phone.

A website cannot reach a closed browser by itself. Each browser keeps a connection to the service of the company that makes it, and only that service can wake it up: Apple for Safari and every icon on an iPhone, Google for Chrome, Mozilla for Firefox, Microsoft for Edge. So a notification always passes through a third party, and LinkTrack otherwise has none on its pages.

## Decision

**LinkTrack sends notifications with the standard for the web, Web Push, straight to the service of the browser's company.** Nobody else is in between, and they are off until somebody turns them on for a device.

### 1. What the company sees

- The text is encrypted for the one browser (RFC 8291). The company carries it and cannot read it.
- It sees that linktrack.app sends something to this browser, when, and how large it is. LinkTrack makes every text the same length, and the name under which a newer notification replaces an older one looks random. So neither says what kind of news it is.
- It gets no name, no email address and no account number from LinkTrack. LinkTrack signs with a key of its own (RFC 8292) and names its web address as the contact.

### 2. Numbers, and names only for a device that asks for them

A notification has numbers: "3 people played your music". Encryption does not help against the person beside the phone, unreleased music is confidential, and recipients never agreed to stand on somebody's lock screen. Names are one press away, behind the sign-in.

Since 2027-01-01 an artist can choose "Show names and track titles" (maintainer decision, #394). The words beside it say that anyone who sees the screen can read them.

- It is a choice for **one device** (`push_device.show_names`): a phone in a pocket and a computer in a studio are not the same. It is off on every device that had notifications before, and off again whenever they are turned on anew.
- It stays while the sign-in has run out, like the notifications themselves (section 3). A sign-in ends after a day, so names that end with it would be no choice at all.
- It names the **newest** person and title, and counts the others: "Mara Example and 2 others played your music". A newer notification takes the place of the older one, so the oldest name would say again what is known already.
- A release stands under its own title, and somebody who was deleted from the contacts is a number.
- Names and titles are cut. So the text stays readable, and every message keeps the one length of section 1.
- **The track pool has numbers, whatever the switch says.** Artists are promised numbers there.

### 3. A device belongs to a person, and ends when somebody ends it

A sign-in ends after a day without use. Notifications that end with it would leave exactly the people alone who open LinkTrack only when it tells them something. A notification has only numbers in it, or the names that somebody asked for on that device, so it goes on when the sign-in has **run out**. It ends at once when somebody **ends** the sign-in, or takes the access away.

**The mechanism.** `push_device` points to the session it was turned on in, and the database deletes it together with that session. So every way to end a session ends the device: Better Auth's own, our own queries, a deleted account, and one that somebody writes next year. The one exception is made in one place: Better Auth deletes a session that ran out while it looks who is signed in, and its hook (`session.delete.before` in `src/server/auth/auth.ts`) refuses that when a device hangs on the session. The row then stays, and signs nobody in.

Why the row stays, and the end of the session is not simply read from its expiry when it is deleted:

- A password reset or "sign out everywhere" on the computer must also end the phone whose sign-in ran out last week. When its row is gone, these find nothing to delete, and no hook or trigger hears of it.
- Those ways delete sessions that ran out and sessions that did not in one statement. Judged by their expiry alone, the first kind would keep its notifications.
- If the hook were missing, a device would end too early and not too late. If it throws, because the database does not answer, the deletion does not happen and the request fails: nothing ends, and the next request tries again.

**What ends a device:** signing out there, also when the sign-in had run out before; ending its session or all sessions; a password reset, by email or with `pnpm auth:reset-password`; a new password, when it signs out the other sessions; an admin who signs the account out or suspends it; a deleted account, and leaving the pool for an account that only listens. Better Auth's `/revoke-other-sessions` is closed, because it looks only at sessions that have not run out; no page used it.

**Turning two-step sign-in on or off** replaces the session of the person who did it. The device moves along, because nobody signed out.

**The old sign-in goes with the device.** Its row holds an IP address and the name of a browser. When a device ends or moves to another sign-in, the row is deleted if it had run out (`src/server/services/phone-devices.ts`).

**The browser says that it is there.** When LinkTrack is opened or comes back to the front, a browser with notifications tells the server its address (`/notifications/browser`), at most every ten minutes. It also does so at each sign-in, after a press, and when a notification was still on the screen. Every other browser asks nothing. The address is a secret of that browser, so this also works when nobody is signed in. With it, the server

- hangs the device on the new sign-in of the same person,
- ends it when **another person** signed in there. The first person's notifications stop, although nobody pressed anything: they are not for whoever uses the browser now. The other person has none until they turn them on,
- forgets a device after **90 days** in which its person was not signed in there. Opening LinkTrack without signing in does not count: otherwise a press now and then would keep a lost phone for ever,
- counts from this moment (section 5), when the person is signed in,
- takes a **new address** in place of the old one. Addresses at Microsoft end after about 30 days, and a browser may change its address by itself. The browser remembers which address the server has. 14 days before the end it asks for another one, and it sends both. It does so only after the server has said that the person is signed in, because a browser has one address at a time and the old one has to go first. When the connection breaks in between, the next visit goes on from there. This needs a visit in that time: in an Edge that nobody opens for 30 days the notifications end. They also end when something new was sent to the old address before that next visit: the company then says that it is gone, and the device is deleted.

Visits go one after another, in all tabs of the browser (`navigator.locks`). A press starts two of them, and the second one would otherwise send an address that the first one has just replaced.

"Sign out" also sends the address, because the server no longer knows the browser when the sign-in had run out.

**A press goes to a window that is open.** A service worker sees the address a window was loaded with, and not where somebody went in LinkTrack since. So it asks all windows at once whether they go there, takes the one that shows the page already or else the one in front, brings it to the front and sends it the path. The page does the rest (`src/components/notifications/use-visit.ts`): it reads its page again when it is there already, and goes there otherwise. It asks first when a campaign message is not saved, or when somebody typed into a field of this page. A new window opens when none is open, when none answers in 0.7 seconds, or when the only ones show a public page, such as the guide, or a recipient's page. Chromium allows one thing for each press, a window to the front or a new one, so nothing comes to the front before it has answered. On an iPhone or iPad the icon has one window, which wakes up late. There it is not asked, and nothing is ever opened over it: the message waits until the page is awake. So the public pages listen as well (`src/components/notifications/hear-press.tsx`), and a test finds a page without it. Only "Page not found" does not, because it is sent with the recipients' pages too. An iPad may say that it is a Mac, and then gets the 0.7 seconds.

**A press without a sign-in** leads to the sign-in and then to the page of the notification. The browser keeps for an hour which page it was, and Home sends them there. Only the pages in one short list are ever opened (`src/lib/notice-link.ts`).

### 4. The address is a secret

Whoever has the address of a browser and LinkTrack's key can write to it. The address is never in a log, an error or the data download, which names only the company.

The address comes from the browser, so it is input from outside, and the server calls it. Only the hosts of the four companies are allowed, over https, on the default port, without a user name in it. It is checked when it is saved and again before every sending, and redirects are not followed. The browser tests have a stand-in on this machine; that takes a build made for the tests **and** `APP_URL` on localhost, and no setting of a server turns it on.

### 5. Once a minute, and at most once

- **The number is a total:** everything since the person last opened LinkTrack in a browser with notifications (`push_preference.opened_at`), on all their devices together. A newer notification takes the place of the older one, which may be unread, so a number for the last minutes only would be too low.
- It goes out only for a kind that has something newer than the last notifications (`told_until`). Several things of a kind are one notification.
- **At most one batch every 5 minutes for a person.** What comes in between is in the next one. A newer notification replaces the older one without another sound.
- Opening LinkTrack takes the notifications off that screen. Those on another device of the same person stay until LinkTrack is opened there: a website cannot take one back without showing another.
- The worker asks once a minute. The news is read first, then the time moves in one statement that only one worker can win and that fails when the person opened LinkTrack meanwhile, and then it goes out. So nothing is sent twice. What fails on the way is in the next total.
- Eight people are handled at once, and eight messages to each company. A company that did not answer three times in a row is left alone until the next run, which also brings their news to people who have no device at another company. After 45 seconds a run begins with nobody new; the others keep their news, and those who wait longest come first. The queue ends a run after 120 seconds.
- The last 10 seconds wait for the next minute. Whoever reads a chat at that moment has read the message by then, and a row that is still being saved is not missed.
- Counted are people and not events, with the rules of the rest of LinkTrack: a play is more than 5 seconds, without bots, the artist's own visits and the sample data. An answer counts when it last changed, because the tap on "Will you play it?" and the comment after it are one row.
- Turned on, they start from now. After a day in which the worker stood still there is one summary.

### 6. The file that the browser keeps

`public/notifications.js` shows a notification, and opens its page or sends an open window there. It answers no request and keeps no page, so it can never show an old LinkTrack. It is registered by the press on the switch and by nothing else, and never on a page for recipients.

### 7. The key

LinkTrack makes the key on first use and keeps it in the database, encrypted with `ENCRYPTION_KEY`, so there is nothing to set on the server. `pnpm keys:rotate` encrypts it again. The key itself stays: with a new one, every browser would have to be asked again.

### 8. A contact with a bell

An artist who sends a track to fifty people often waits for two of them. A bell on a contact, "Tell me when they listen", gives these a notification of their own (maintainer decision, #395). It belongs to the contact (`contact.bell_since`), so it stays for the next campaign.

- **Two notifications for each person and track or release:** the first open of the page ("opened") and the first play of more than 5 seconds ("played"). Opened is never called listened, because programs that check links open pages too, and only the known ones are left out. Somebody who did both by the time of a run gives one, "played".
- They go out with the next run and do not wait for the 5 minutes of section 5, and they stay on the screen beside each other.
- **What was told is not stored.** The first open and the first play are times that LinkTrack has already, each of them lies in one window only, and the windows follow each other (`push_preference.bell_until`, claimed in the same statement as `told_until`). So two workers, two visits at once or a restart give no second one. A first time before the bell was turned on, or before the person last opened LinkTrack, is not told.
- **Nobody is counted twice.** A first play that a bell told is left out of "3 people played your music" until the person opens LinkTrack again. A later visit counts there, as for everybody.
- It works whatever the four switches say: who turns on a bell has asked for it.
- With names off it says "Somebody with a bell played your track".
- A press leads to that one message on Sent, or to the results of the catalog. Opening the page of the catalog gives nothing, because it is about no track.
- Somebody who opted out gives none, and their page shows no bell.

## Consequences

- LinkTrack stores more about a person: the address of their browser, and when they last opened LinkTrack. The built-in privacy page and the template for a published one name the four companies. A page that is published already has to be changed by hand.
- Somebody who looks at everything on a computer without notifications still gets the whole number on the phone, because that computer says nothing.
- "Download my data" with the devices exists only in the track pool. An artist who is not in the pool has no such download yet.
- The server has to reach `fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com` and `*.notify.windows.com`. A company that adds another host is not reached until the list has it.
- Somebody who picks up a phone or computer on which a person did not sign out sees numbers about that person's music, and with the choice of section 2 also names and titles, for up to 90 days after that person was last signed in there. Accepted: the names are there only after somebody read who may see them, and any new sign-in of somebody else, a password reset or "Turn off on all devices" ends it.
- A session row stays in the database after it ran out, as long as a device hangs on it. Code that tidies up sessions has to leave these alone.
- On an iPhone it works only from the icon on the Home Screen, which has a sign-in of its own.
- The app for the iPhone (#329) needs Apple's other way for apps. What is told, how it is counted and the switches can stay.

## Alternatives considered

- **A service for notifications** (OneSignal, Firebase and others). Less code, and a third party that knows every account and can read the texts.
- **The package `web-push`.** It works. The format is two short standards with worked examples, `node:crypto` has all it needs, and the check of the address has to be ours anyway.
- **Asking for the permission when somebody opens LinkTrack.** Most people say no to that, and a browser does not let a page ask again.
- **Names in the notification for all devices at once.** One switch less to explain, and a choice made in a studio would also count for the phone on a table.
- **A number on the icon.** On an iPhone it stays until LinkTrack takes it away, so it has to be kept right on every device. Left out for now.
- **Pages that work without a connection.** The same file could do it, and could then show an old version of LinkTrack. Nobody asked for it.
