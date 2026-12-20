# Feature ideas

A menu of features LinkTrack could add next, drawn from what similar promo tools offer
(Inflyte, Haulix, Promoly, Label Worx PromoBox) and from what LinkTrack still misses.
A ticked box means the feature is built, checked against the code on 2026-12-20. An empty
box means it is not built. Nothing without a tick is approved.

> **Status lives in [`ROADMAP.md`](ROADMAP.md).** This file is the original menu from
> 2026-12-16 and is kept as the research record.

Researched on 2026-12-16. Competitor details come from their own sites, so they are claims,
not tested facts.

**Effort:** S = under a day, M = 2 to 4 days, L = 1 to 2 weeks.
**Rules** says whether the idea fits LinkTrack's non-negotiable rules (CLAUDE.md §2).

---

## Recommended first five

These finished the core loop. All five are built (2026-12-18).

1. **#1 Real email sending.** Without it nothing leaves the app.
2. **#2 Reply tracking.** Answers the question "who wrote back?".
3. **#4 First-send guide.** Makes the whole flow clear to a newcomer.
4. **#6 Feedback before download.** The feature DJs already know from Inflyte and Promoly.
5. **#20 Daily digest for the artist.** Brings you back when someone listens or replies.

---

## A. Finish the core loop

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 1 | [x] | Real email sending | Approved emails go out one at a time from your own address, with random gaps and a daily cap, never twice. | All of them | M | Fits (§2.1, §2.6) |
| 2 | [x] | Reply tracking | LinkTrack reads your inbox and marks the recipient as "replied" when an answer to a promo arrives. You can also mark a reply by hand. | Promoly, Haulix | M | Fits (only matches replies to promos, nothing else is stored) |
| 3 | [x] | SoundCloud and Trackstack send queue | A keyboard-friendly list: copy the message, open the profile, mark as sent. | (LinkTrack's own design) | M | Fits (§2.2: no bots) |
| 4 | [x] | "Send your first track" guide | A step-by-step walkthrough on Home: upload, pick a person, write, approve, send. | Inflyte onboarding | S | Fits |
| 5 | [x] | Contact timeline | One page per contact: every promo sent, opened, played, how far, feedback, replies. | Promoly, Inflyte | M | Fits |

## B. Feedback and support

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 6 | [x] | Feedback before download | When downloads are on, the recipient leaves a rating and a short comment before the file unlocks. On or off per campaign. | Inflyte, Promoly | S | Fits (downloads stay off by default) |
| 7 | [x] | "Will you play it?" button | One tap on the listening page: "I'll play it", "Maybe", "Not for me". Faster than a written review. | Inflyte one-click ratings | S | Fits |
| 8 | [x] | Feedback report | A clean page or PDF per campaign with ratings, chosen quotes and supporters, to show a label or press. Quotes are only shown when the recipient agreed. | Inflyte PDF reports | M | Fits if the recipient consents |
| 9 | [x] | Support log | Record where a track was played (radio show, mix, chart) by hand or from a recipient's note, shown on the track page. | Inflyte, label promo reports | S | Fits |

## C. Protecting unreleased music

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 10 | [x] | Play limits per link | Stop a link after N full plays or N days, on top of revoke and expiry. | Haulix stream limits | S | Fits (§2.3) |
| 11 | [x] | Stream-only or download per recipient | Let one trusted DJ download while everyone else only streams. | Haulix duplicate promos | S | Fits |
| 12 | [x] | Tagged downloads | Downloaded files carry correct artist, title, label, BPM and key tags, so they land tidy in DJ software. | Inflyte, PromoBox | S | Fits |
| 13 | [x] | Leak watermark | Each downloaded file carries a hidden mark that names the recipient, so a leak can be traced. Needs an audio-processing tool on the server. | Haulix | L | Built 2026-12-18 with audiowmark |

## D. Sending smarter

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 14 | [x] | Follow-up drafts | After seven days without an open or reply, LinkTrack creates one draft with an adjustable workspace-local creation time. You review and approve it. | Promoly (sends them automatically) | S | Fits only as drafts. Automatic follow-ups break §2.1 |
| 15 | [x] | Send in their morning | Schedule each email for the recipient's local morning when their timezone is known. | Haulix email scheduler | S | Fits |
| 16 | [x] | EP and album promos | One promo with several tracks and a queue in the player. | Haulix, Inflyte | M | Fits |
| 17 | [ ] | AI first lines | Optional AI-drafted opening line per recipient (already in the plan). Off without an API key. | Promoly | M | Fits; sends text to an AI provider (ask first) |

## E. Contacts

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 18 | [x] | SoundCloud profile lookup | Paste a SoundCloud profile link and see the person's picture and name, using SoundCloud's official oEmbed (already planned). | (LinkTrack's own idea) | S | Fits |
| 19 | [x] | Warm contacts | Highlights who listens fully and often, so you know whom to send to first next time. | Promoly reaction tracking | S | Fits (first-party data only) |
| 20 | [x] | Daily digest for the artist | One email a day to you: who opened, played, gave feedback or replied. | Inflyte, Promoly | S | Fits |
| 21 | [x] | Genres and tags on contacts | Tag contacts by genre or scene and pick recipients by tag. | Most promo tools | S | Fits |
| 22 | [x] | Duplicate finder | Spots the same person added twice (same email or SoundCloud) and merges them. | CRM standard | S | Fits |

## F. Your page and your release

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 23 | [x] | Listening page look | Your colours, logo, cover, photo and short bio on the page recipients see. Colours and logo are part of Pro and Max where plans are on (built 2026-12-20). | Inflyte, Haulix | M | Fits |
| 24 | [ ] | Press kit | Attach a bio, press photos and links that recipients can open from the listening page. | Haulix attachments | S | Fits |
| 25 | [ ] | Release day | On release day, swap the private link for the public one and draft a "it's out" note to everyone who supported it. You approve each note. | Inflyte pre-saves | M | Fits as drafts |

## G. Insight

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 26 | [x] | Campaign report | Opened, played, listened to the end, gave feedback, replied, as a simple funnel, with CSV export. | Inflyte, Promoly | M | Fits |
| 27 | [x] | Listening heat map | Shows which part of the track people skip to or replay (the drop, the break). | (no competitor found) | M | Fits (first-party, no third-party tracker) |

## H. Running it (important goal, 2026-12-17)

| # | Built | Feature | What it does | Seen in | Effort | Rules |
|---|---|---|---|---|---|---|
| 28 | [x] | One-command server install | `sudo ./scripts/server/install.sh` on a fresh Ubuntu or Debian VM (Google Cloud first): Docker, HTTPS through Caddy, settings with new secrets, nightly backups of the database and uploads, optional copy to a Cloud Storage bucket, plus restore and update scripts. Guide: [DEPLOY.md](DEPLOY.md). | (self-hosted apps) | M | Fits (self-hosting is a first-class goal) |

---

## Not offered, and why

These are common in other tools but break LinkTrack's rules or its purpose.

- **Automatic follow-ups.** Breaks §2.1: nothing is sent without your approval. #14 is the allowed version.
- **A shared pool of DJs to send to** (Promoly's network, Digital DJ Pool). Turns LinkTrack into a bulk mailer (§2.6) and means handling other people's contact lists.
- **Automated SoundCloud or Instagram messages.** Breaks those platforms' rules (§2.2). The send queue (#3) is the allowed version.
- **DJ software plug-ins** (Inflyte's rekordbox link). This needs a partner deal with Pioneer DJ. Tagged downloads (#12) get most of the benefit.
- **Hidden email open pixels.** Not decided. They are first-party, but they hurt deliverability and privacy, and Apple Mail fakes opens anyway. Listening-page visits already show real interest.

---

## Sources

- Inflyte: [inflyteapp.com](https://inflyteapp.com/), [FAQ](https://inflyteapp.com/faq), [rekordbox integration](https://findyoursounds.com/inflyte-launches-groundbreaking-new-promo-integration-with-pioneer-djs-rekordbox/)
- Haulix: [watermarking](https://support.haulix.com/help/watermarking-explained), [promo screen](https://support.haulix.com/doc/understanding-the-promo-screen), [plan features](https://haulix.com/SignUp)
- Promoly: [site](https://promoly-web.pages.dev/), [DJ feedback collection](https://promoly-web.pages.dev/resources/djs-feedback-collection/)
- Label Worx PromoBox: [App Store](https://apps.apple.com/app/id793962755)
- Digital DJ Pool: [music promotion](https://digitaldjpool.com/music-promotion)
