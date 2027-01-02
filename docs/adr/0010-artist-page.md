# ADR-0010: A public page for each artist at /@name

- **Status:** Accepted
- **Date:** 2027-01-01
- **Deciders:** maintainer (the looks, and that the artist picks one); the rest is a proposal with the pull request

## Context

Artists put one address in their profile on Instagram or SoundCloud and need everything behind it: the new release, dates, a mix, an address for bookings. Most use a service that knows nothing of their music. LinkTrack has their tracks, covers, shops and release days already.

Everything LinkTrack showed to people without an account so far was private: one link for one person, hidden from search engines. This is the first page that is meant for everybody, so unreleased music must not be able to get there, and it is the first place where strangers see what an artist typed without being sent there by them.

## Decision

**Each workspace can have one public page at `linktrack.app/@name`.** It is off until the artist turns it on, and only admins and testers have the feature until `ARTIST_PAGES=open` (section 10).

### 1. The address

- Lower-case Latin letters, digits, dot, dash and underscore, 3 to 30 of them, with a letter or a digit at both ends. Other alphabets are refused because their letters can look like Latin ones, and an address has to be typed from a flyer. The **name** on the page can be in any writing.
- "@" keeps artists' names and pages of LinkTrack apart for ever. Names of our pages are refused anyway, with names that sound like staff or like LinkTrack, also in another spelling ("L1nk-Track"). A test compares the list with the folders of the app.
- All addresses are in one table with the address as its primary key. So the database decides when two people want one name at the same moment, and no code has to.
- After a change the old address leads to the new one for **90 days**, and nobody else can take it: a printed flyer keeps working, and nobody can pose as the artist the day after. A page holds at most five addresses, so that nobody collects names. An address that was changed before the page was ever on is free at once, because nobody knows it.

Next.js gives folders that start with `@` a meaning of its own (parallel routes), so `src/proxy.ts` leads `/@name` to `src/app/artist-page/[address]`. That folder has no address of its own: asked for directly, it is not found.

### 2. What is on it

- Name, picture, a line or two and the profile icons come from the artist's profile. They are kept in one place only. Of a long bio the page shows the beginning.
- Parts, in the artist's order: a **link**, a **release**, **shows**, a **text**, an address for **bookings**, and **listen**, which plays shorts. Each can be off, or be there between two days on the artist's clock. One link may stand out.
- **Shows** have a day and no hour or time zone: it is the day at the place of the show. A date is there until that day is over everywhere on Earth, which is 12:00 UTC of the next one. A list without a coming date is not shown.
- **Bookings** is a button. The address is not in the page, only in the answer to the press, because programs collect addresses from pages.

### 3. Unreleased music cannot get there

A release on the page is a pointer to a track and holds no title, cover or shop of its own. All of it is read from the track at every view, and only when the track is marked as released, is not archived, is not sample data, and its release date, if it has one, has come on the artist's clock. When the artist takes a release back, it is gone from the page and its cover answers "not found" at the next request. The unreleased title is in no page source, and the server writes it in no log. What the page plays follows the same rule (section 11).

A link that was meant for a few people is refused, and left off the page when it is stored already: a SoundCloud link with its secret, an audio file on Dropbox, and LinkTrack's own pages for one person (`src/server/domain/private-links.ts`). A short `on.soundcloud.com` link does not show what it opens, so it is opened at Save and the full address is stored. An address inside words counts as well: Save refuses a private or a short one, and what is stored already, or stands in the bio of the profile, is cut out of what visitors read. A Dropbox folder may be there, because artists keep press photos in one. The links under the name come from the artist's profile, which takes any link, so a private one is left off there too.

An EP or album (`release`) has no state of its own yet that says it is out, so only tracks can be on the page for now.

### 4. Two looks, and room for more

"Classic" has a small round photo and every link in a row of one height. It is what a page starts with. "Headliner" has the photo over the whole top with the name on it. A look is a name in `PAGE_LOOKS`, a value of the enum in the database, and one file in `src/components/artist-page/looks` with its style sheet and its markup. The artist picks the look and one colour; words on that colour are black or white, whichever is readable. All of it is free.

### 5. The page is HTML of our own, not React

It is an answer of a route handler, written by a small template function that makes text of everything an artist typed. With React, the page would bring more than 100 kB of script for a list of links, on a phone with a weak connection in front of a club. Now it has about 15 kB before compression and 5 kB after it, two typefaces from this server, and one small script of our own, for sharing and for the address for bookings. It works without JavaScript: what opens is a `<details>`, and the button for bookings is a form.

The same function makes the preview in the editor, so the artist sees exactly what visitors get.

### 6. Protection

- Nothing comes from another host. Covers that an artist keeps elsewhere are fetched by the server, as on listening pages.
- A CSP that starts at `default-src 'none'`, no cookies, no referrer for the sites it links to, `rel="noreferrer nofollow ugc"` on everything an artist typed, https only.
- An address nobody has, a page that is off, an artist who may not have one and a suspended account give one and the same answer. The page that says so is the same for all of them.
- The rate limits of listening pages, counted apart.

### 7. The editor

- It is at Account, Artist page (`/settings/artist-page`). Name, picture, text and profile links are changed in the profile, because that is the one place for them.
- **One Save for everything.** Parts, order, look and colour are kept together, so visitors never see half a change, and a page that was saved in another window in the meantime is not overwritten: the second Save is refused and says why. Turning the page on saves first, so what goes public is what is on the screen.
- **The address is a step of its own**, because it works at once and the old one leads on for 90 days. `changeAddress` in `src/server/services/artist-page-editor.ts` is the only way to choose one.
- **Choosing the name comes with Pro and Max** (maintainer decision, 2027-01-01, #370), the benefit `ownAddress` in `src/server/domain/plans.ts`. It is the only thing about the page that does: everything else is in Basic. `changeAddress` asks for the plan at every change, whatever the editor shows. A name that was chosen stays when the plan ends, because it is printed on flyers and written in profiles; it can then not be changed. Nothing stores which addresses were chosen, and nothing needs to. Without plans on the server every artist can choose, and on a copy without a licence nobody can, like every paid extra.
- **The plan cards speak of it only with `ARTIST_PAGES=open`.** Before that, they would sell something artists cannot have.
- **A new page starts with an address LinkTrack makes**: the artist's name in Latin letters and four digits, "nova-lights-4827", or "artist-4827" when nothing of the name can be written that way or it is refused. So nobody has to think of an address first, and a name alone is never taken by pressing a button.
- A page starts off. To turn it on, the email address of the account must be confirmed, where the server can send that email.
- A release can be picked only from the artist's own tracks that are out. One that is taken back later stays in the editor with the words "not out", and is not on the page.
- The picture of a link is cut to a square of 256 pixels in the browser. It is shown at 48 pixels, so a long list of links stays light.

### 8. Reports, and taking a page down

- Every page has a small link "Report this page" at its end. It leads to `/@name/report`, a plain form that works without JavaScript and sets no cookie. It asks what is wrong (not theirs, pretends to be somebody else, harmful or illegal, something else), takes up to 1,000 letters, and an email address **only from somebody who wants an answer**. LinkTrack sends no email by itself; an admin answers by hand.
- **Reports cannot fill the database.** One visitor sends five in an hour, counted in memory so that no IP address is stored. One page gets 20 in a day, counted in the database so that many visitors cannot get past it. Somebody over a limit reads the same sentence in both cases and is pointed to trying later.
- **Nothing happens by itself.** Many reports do not hide a page, or a group could take a rival off the web. A platform admin sees the page as it is now under Admin, Artist pages, and takes it down with a reason or keeps it. Both close all its open reports.
- **A page that was taken down looks like one that never existed**, also its pictures, its address for bookings and its report form. The artist reads in the editor that it is down and why, and never who reported. They can go on editing, and cannot turn it on. Their address stays theirs.
- **An admin can bring it back**, and it is then as it was: on if it was on. So a decision that was wrong leaves no trace for visitors, and every step is in the audit log.
- Reports are deleted 90 days after the decision, and after a year if nobody decided. The reason on the page itself stays until the page is brought back.

### 9. Sharing: the picture in chats, the button and the QR code

- **A chat shows a picture made for the page**, 1200 by 630 pixels, with the name, the photo, the first line and the address, in the look and the colour. It is at `/@name/card` and is drawn on this server by `next/og`, as the icons for home screens are. It is asked for like the page itself: when the page is off, suspended or taken down, it answers "not found" too. A chat app may keep its own copy of a picture that it has shown once; nobody can take that back.
- **The program that draws asks a font service for every letter it does not have.** So `src/server/domain/artist-page/card.ts` reads from the typefaces which letters they have, and nothing goes to the drawing that they lack. It also breaks the lines and turns Hebrew round, which that program cannot. Latin, Greek, Cyrillic and Hebrew names are drawn. A name in other writing, such as Arabic or Japanese, is not: the picture then has the address in its place, and the chat writes the name under it.
- **`sharp` reads the artist's picture**, because the drawing cannot read WebP, and makes a JPEG of the result, a tenth of the size of the PNG. Next.js brought it along already, so nothing new is installed. It only gets files that the server checked by their bytes when they were uploaded. Of the small packages for WebP alone, the best known one had four releases within a day after a year and a half without any, which is a reason not to take it in.
- Drawing takes about half a second of the server's time. Pictures are drawn one after the other, the last 50 are kept in memory, and the address has a code of what is on it, so a chat asks again only after a change. One visitor can ask for 20 in a minute.
- **Share** is a button in the corner of the page. It opens the phone's own window; where there is none it copies the address, and where that is not allowed it shows it. It is hidden until its script runs, so nobody without JavaScript sees a button that does nothing. The preview in the editor runs no script and does not have it.
- **The QR code** is in the editor under Address, as a PNG of 2,000 pixels and as SVG for print, made with `uqr`, which two-step sign-in uses already. It holds the address and nothing else, no count and no detour, so it works for as long as the address does: for 90 days after a change, which the editor says beside it. A test reads the code with a reader of its own.

### 10. How many people came

- **Numbers of a day for each page**, in `artist_page_day`: how many visitors it had, on the artist's clock, and how much it played (section 11). Nothing in the database says who, when or from where. A row goes after 400 days, and with the workspace.
- **A visitor is a browser that had the page in sight for a second, once a day.** The page says so itself, with a request to `/@name/visit`, so a preview in a chat is none, and neither is a page that opened in the background. Programs that give their name are left out with the list that listening pages use. Without JavaScript nobody is counted.
- **To count somebody once, the server remembers them for the day, in memory and nowhere else**: a code made of the address on the internet, the browser's name and a random key that each page has for one day (`src/server/domain/artist-page/visitors.ts`). When the day is over, key and codes are dropped, at the latest an hour later. After a restart somebody can be counted twice that day; a stored code would prevent that, and would be something about a person.
- **It is not exactly people, and the editor says so.** Two people with the same browser behind one Wi-Fi are one visitor, a phone that changes the network is two, and somebody who comes on three days is three over a month.
- The artist is not counted in a browser where they are signed in. That is the only cookie anybody looks at, and the page sets none.
- **Made-up visitors fill nothing.** One address on the internet can be 50 browsers on a page and day, a page 20,000, all pages together 200,000. Past that nobody new is counted that day. Another site cannot send visits, and every request gets the same empty answer, whether the page exists, is off or was taken down.
- Every page has one line that says that visits are counted, and plays where there are any.

### 11. Listen: shorts of what is out

- **The part plays the 45 seconds that the artist chose for the track pool, and never the whole track.** So nothing new is uploaded, cut or chosen, and the sound of a whole track has no address on the page. The artist adds the part like any other; it is never there by itself, there is one at most, and no plan is needed for it.
- **A track plays only while three things are true**: it is out (section 3), it can be heard in the pool, and it carries the name of the artist's profile. An artist may use another name that nobody should connect with them, and then the page must not do it. All three are asked at every view and again for every piece of sound, and every two seconds while one goes out (`src/server/services/artist-page-tracks.ts`). The editor names the tracks that visitors hear and those that are missing, with the reason. Without a track the part is not on the page.
- The list is not stored: a track that goes into the pool later is on the page then, which the editor says beside the part. Somebody who wants one track only can leave the part out and link to it.
- **Every refusal is the same "not found"**, as for pictures: a page that is off, a part that is off, a track of somebody else, a start that was moved. The address of a sound has the version of its file, so a page that was open for long never mixes two files.
- **Nothing loads before a press**, and one track plays at a time. `media-src 'self'` is in the CSP only on pages with the part. Without JavaScript the part is not shown, and everything else works.
- **A page sends at most 5 GB of sound a day**, more than 2,800 shorts, because the traffic costs money. Then the page says that it did not play. The artist's storage and plan have nothing to do with it. One address on the internet can have 12 answers open.
- **A play is more than 5 seconds that were really heard**, once a day for each visitor and track, counted like visitors in section 10 and shown beside them. Plays here are not in the pool's numbers, in its Top 10 or in the artist's results there, because nobody knows who it was.

### 12. The setting

`ARTIST_PAGES`: `testers` (default), `off`, `open`. `testers` is for trying it on the live server: only workspaces with a platform admin or somebody from Admin → Testers among the members can have a page, and search engines are told not to list it. Nobody is on that list at first, and an address counts only once its account confirmed it. While it is off, `/@name` is an address like any other that does not exist, and no menu speaks of it. Until #426 the default was `off`, and `testers` was called `admins` and had no list; the old name still works.

## Consequences

- LinkTrack is now a place where strangers can read what somebody typed. Before `open`, the published privacy page and terms have to cover that, and somebody has to look at the reports, because LinkTrack sends no email about a new one.
- HTML of our own has no React and no components of the app. The looks do not follow the themes of the app, which is right for a page that belongs to the artist.
- The photo is the artist's picture of 512 pixels. It is sharp in "Classic" and on a phone, and soft in "Headliner" on a large screen. A larger original needs a change of the picture upload.
- Later, each in an issue of its own: more numbers, more looks, sitemap entries.

## Alternatives considered

- **`linktrack.app/name`.** Shorter, and every new page of LinkTrack could meet an artist who has that name.
- **`name.linktrack.app`.** Needs a certificate for all subdomains, and cookies and security rules for each.
- **A page in React like the rest.** Measured on the listening page: several times the size for no gain here.
- **Copying the title, cover and shops into the part when it is made.** Simpler to read, and wrong as soon as the artist changes the track or takes it back.
- **Permanent redirects from old addresses.** Browsers keep them for ever, also after somebody else has the name.
