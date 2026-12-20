# Roadmap

Where LinkTrack stands and what comes next. Updated 2026-12-20.

It merges three sources:

- the feature menu in [FEATURE_IDEAS.md](FEATURE_IDEAS.md), checked against the code;
- the maintainer's decisions so far;
- the [security assessment](security-assessment-2026-12-18.md) and the
  [production readiness review](production-readiness-review.md) of 2026-12-18.

The bug report from the same review round is still being written. Its fixes
will be added to "Now" when it lands.

**Order of work:** finish what is in progress → launch blockers → pilot with a
few artists → new features chosen from what the pilot teaches.

---

## 1. Built

Everything from the feature menu that exists in the code today.

| # | Feature | Notes |
|---|---|---|
| 1 | Real email sending | Paced, daily cap, never twice |
| 2 | Reply tracking | Inbox check plus "mark as replied" |
| 3 | SoundCloud and Trackstack send queue | Keyboard-driven |
| 4 | "Send your first track" guide | On Home |
| 5 | Contact timeline | On each contact's page |
| 6 | Feedback before download | Per campaign |
| 7 | "Will you play it?" button | On the listening page |
| 8 + 9 | Support log and shareable feedback report | On the track page. Names, quotes and links only with the recipient's consent. Built 2026-12-19 |
| 10 | Play limits per link | Plays and expiry, plus revoke |
| 11 | Download per recipient | Per link |
| 12 | Tagged downloads | ID3 for MP3, tag chunk for WAV |
| 13 | Leak finder | Every WAV and MP3 download carries a mark unique to the link; "Find the leak" names whose copy a file was ([design](superpowers/specs/2026-12-18-leak-finder-design.md)). Built 2026-12-18. Since 2026-12-20 the mark sits in a few windows of about 2 s in the quieter parts; the rest of a WAV is the master bit for bit. Not for the stream, SoundCloud-hosted tracks or archives |
| 14 | Follow-up drafts | Drafts only; the artist approves |
| 15 | Send in the recipient's morning | 09:00–11:00 their time when the contact has a time zone; per-campaign checkbox, off by default, shown when someone has a time zone. Built 2026-12-19 |
| new | Compressed copy for streaming | Listening pages and the artist's players stream a 320 kbps MP3 copy of each uploaded WAV, made by the worker; downloads stay the original. Built 2026-12-19 |
| 18 | SoundCloud profile lookup | Official oEmbed |
| 19 | Warm contacts | First-party data only |
| 20 | Daily digest | Opt-in |
| 21 | Genres and tags on contacts | |
| new | Better list pages | Each list has its own page (paged, search, order), "Add to list" from the contacts screen, last campaign per list, start a campaign from a list. Built 2026-12-20 |
| 22 | Duplicate finder | Merge or dismiss |
| 26 | Campaign report | Funnel plus CSV |
| 27 | Listening heat map | Track page and campaign results: parts heard and replayed, by number of people, from three listeners up. Built 2026-12-19 |
| 16 | EP and album promos | Releases of 2 to 20 own tracks, one link per person, results per track. No cover art, no zip, no shared report for a whole release. Built 2026-12-20 |
| 28 | One-command server install | Backups, restore, update scripts |
| new | Report a problem | From Help: artists report a problem with the page filled in, and read the answer in the app; admins answer and set the status in the admin area. Built 2026-12-20. No screenshots or back-and-forth thread yet |
| new | Connect Gmail | One button in Settings → Email, sends through the Gmail API with only `gmail.send`; app passwords stay under "Other ways". Off until `GMAIL_CONNECT_ENABLED`; the public needs Google's verification first. Replies are marked by hand; looking for them with an added app password is not proven yet (docs/PROJECT_CONTEXT.md §3.3). Built 2026-12-20 |

Also built outside the menu:

- uploads with waveform player;
- bounce detection;
- the Sent page;
- inbox-placement check;
- opt-out line switch;
- profile picture;
- 1 GB upload limit;
- Google sign-in;
- own colours and logo on listening pages, part of Pro and Max (built 2026-12-20);
- reusable message templates and "Copy" on every campaign (built 2026-12-19);
- email confirmation and password reset;
- the leak finder in the side menu, and on Home on phones (built 2026-12-19);
- a help page about SMTP and connecting an email account (built 2026-12-20);
- sample data for new artists: "See it with sample data" on Home fills an
  empty workspace with a made-up track, eight made-up people and a finished
  campaign, and one click removes it (built 2026-12-19);
- campaign steps that lead on by themselves, a review step with one closed row
  per message, and shorter starting texts (built 2026-12-20).

## 2. In progress

| Work | State |
|---|---|
| **Admin area:** overview, system health, users, suspend, log | Done and reviewed, merged 2026-12-18 |
| **Plans and payments:** Basic / Pro / Max (Basic was called Free until 2026-12-18) | Started ([plan](superpowers/plans/2026-12-18-admin-and-plans.md)): plan limits, given plans, the artist's Plan page (on with `PLANS_ENABLED`) and the editable legal pages are built. Admin, Plans sets names, storage and prices (built 2026-12-20; prices are hidden until an admin shows them). Ideas for more benefits: [PLAN_IDEAS.md](PLAN_IDEAS.md). Buying a plan through Polar is built (2026-12-20) and off until the server has a key ([DEPLOY.md](DEPLOY.md), "Selling plans"); it has not been tried with the real Polar yet. |
| **Public pages:** guide, features, plans, landing links | Done, merged 2026-12-18 |
| **Launch video** | Waiting for the production data files and three answers |

## 3. Ruled out

| Feature | Why |
|---|---|
| 24 press kit, 25 release day | Maintainer left section F out (2026-12-16). 23, colours and logo on the listening page, came back as a Pro feature. |
| 17 AI first lines | Only if free; no free provider, so not now. |
| Automatic follow-ups | Breaks rule 1: nothing is sent without approval. |
| Automated SoundCloud or Instagram messages | Breaks those platforms' rules (rule 2). |
| DJ software plug-ins | Needs a partner deal with Pioneer DJ. |
| Hidden email open pixels | Hurts deliverability and privacy. Apple Mail fakes opens anyway. |
| Sign in with Apple | Needs a paid Apple developer account. |

## 4. Now: launch blockers

Do these before inviting artists to rely on the hosted site. Items marked
**(you)** need the maintainer; the rest can be built.

1. **Content Security Policy for the app pages:** listening pages and shared
   reports have a strict one; the rest of the app has none yet. Start in
   report-only mode. HSTS, `X-Content-Type-Options`, `Referrer-Policy` and
   framing protection are done (2026-12-18). (Security assessment, findings
   1 and 2.)
2. **Check two server settings (you, 2 minutes):** `APP_URL` is
   `https://linktrack.app`, and port 3000 is closed on the VM firewall.
3. **Check the Google sign-in redirect (you, 2 minutes):** Google Cloud must
   list `https://linktrack.app/api/auth/callback/google`.
4. **Mail for the domain (you):** the site runs at linktrack.app, so the
   domain is done. Still to do:
   - choose the account-email sender;
   - publish SPF, DKIM and DMARC.
5. **License, name and contacts (you):**
   - choose the license;
   - check the name and trademarks;
   - set a monitored support address and a security-report address.

   These are in [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md).
6. **Terms, privacy, refunds and acceptable use.**
   - Templates for terms, privacy and refunds are in the admin area. The
     maintainer edits and publishes them; nothing is published by itself.
   - There is no template for acceptable use yet.
   - Have a lawyer review them before taking money.
   - The hosted privacy notice must explain who handles artists' data.
7. **Off-server backups and a restore drill:**
   - backups copied to a Cloud Storage bucket;
   - one witnessed restore of the database and audio to a spare machine,
     with the time it took written down.
8. **Alerts, not just a health screen:** built 2026-12-20. The server emails
   its admins when a backup is missing, the disk fills, emails stop or the
   website does not answer. Still to do by hand: a free outside check for when
   the whole server is down ([DEPLOY.md](DEPLOY.md#when-the-whole-server-is-down-free)).
9. **Out-of-date text:** done 2026-12-19. WHY_LINKTRACK.md, the
   FEATURE_IDEAS.md checkboxes, the guide and the features page match what
   is built.

## 5. Next: after a small pilot

Candidates, ranked by the readiness review and the maintainer's goals. Pick
from these with the pilot's feedback.

| # | Feature | Why | Effort |
|---|---|---|---|
| new | Paid label demo lists | To confirm: the 2026-12-18 design (§9) agreed on it, but the plans rules of 2026-12-20 say contact data is never sold. Not offered on any plan or page until decided | L |
| new | Object storage for uploads | Saves no money at today's size; look again around 100 GB of uploads ([estimate](PLAN_IDEAS.md#archiving-does-it-save-money)) | M |
| new | Stronger leak finder engine | Since 2026-12-20 the mark sits in a few short windows of the quieter parts, and is found in whole tracks and usually in half of one; the maintainer accepts that only whole tracks over 2:30 are covered. Improve finding clips, pieces that were sped up or pitched, and re-recorded audio, without making the mark louder or longer | M–L |

## 5a. To reconsider: sharing DJs between artists

Reopened by the maintainer on 2026-12-18. Earlier ruled out as a "shared
pool", because a pool everyone can mail turns LinkTrack into a bulk mailer
(rule 6). Two narrower shapes to design later:

| Shape | What an artist sees | What keeps it within the rules |
|---|---|---|
| **Friends share** | An artist you've accepted as a friend can share a DJ with you: name, SoundCloud, public demo route, and their notes on how the DJ replies | Each share is one person picking one contact. Private email addresses are not shared unless the DJ published them as a demo address. |
| **Feed** | A feed of what friends did: "played to the end", "replied", "added to a set", plus new demo routes they found | Shows activity, not addresses. A DJ who opted out of one artist's mail is never suggested to others. |

Open questions for the design (ask before building):

1. Does a shared DJ count toward the daily cap of both artists, or only the sender?
2. May a DJ see, or ask, which artist shared their name?
3. Free for all plans, or a Pro feature?

Legal note: a DJ's email given to LinkTrack by one artist is that artist's
data. Passing it to another artist needs a lawful basis (GDPR Art. 6 and
Art. 14 notice). Sharing only public demo routes avoids that.

## 6. How to use this file

- When a feature ships, move it to **Built** in the same pull request.
- When the maintainer rules something out, move it to **Ruled out** with the
  reason and the date.
- New ideas go to **Next** with a one-line reason; nothing there is approved
  until the maintainer says so.
