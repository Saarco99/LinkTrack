# ADR-0007: Listener accounts and a time-limited track pool

- **Status:** Accepted. ADR-0008 changes comments, who sees numbers, and downloads (sections 3, 4, 5 and 8)
- **Date:** 2026-12-29
- **Deciders:** maintainer
- **Adds to:** ADR-0001 (every account has a workspace) and ADR-0003 (every domain table is scoped by workspace)

## Context

LinkTrack sends a track to people the artist already knows. A **pool** of tracks by genre (#172) lets new DJs, producers and labels find an artist. It needs people who listen but have no music, contacts or campaigns: **listener accounts** (#171).

Three things in the code stand in the way, and each is hard to undo:

1. **Every account gets a workspace** in the sign-up hook (`src/server/auth/auth.ts`), and every page of the app asks for one (`requireMember`).
2. **Every domain table is scoped by workspace.** What a listener does belongs to a person, not to a workspace.
3. **Audio is private.** Today it is served only to the artist, or through a listening link made for one recipient. The pool plays a track to people the artist never picked.

It also makes LinkTrack a place where people publish music for others, which brings new legal duties.

## Decision

### 1. One account, two sides

- A listener signs in with the same account system as an artist (`user`, Better Auth: password, Google, two-step sign-in). There is no second account table and no "type" on the account.
- **What an account can do follows from what it has:** a workspace opens the artist app, a `listener_profile` opens the pool. A person may have either or both, and may add the other one later.
- `listener_profile` has the user id as its key, a public name, a role (DJ, producer, label, press, music lover), genres, and whether they want the weekly email (off).

### 2. Accounts without a workspace

- The sign-up form for listeners says so in the request, the way the sign-up time zone already travels (`signUpTimeZone`, also through Google). The hook then makes no workspace, and the first visit to `/pool` asks who the listener is and makes the `listener_profile`. A request that says nothing gets a workspace, as today.
- `requireMember` stays the only way into the artist app. For an account without a workspace it goes to `/pool` when there is a listener profile or the pool is open to that address, and to `/no-workspace` when not, before the page reads anything. Route handlers ask with `findMember` and answer 401; the two that Google and SoundCloud send the browser back to go to the sign-in page. `/admin` needs a workspace member first, so a listener never gets there.
- `requireListener` is the matching boundary for `/pool`: a valid session and a listener side. `open` in its answer says whether the pool itself is there for them now, which also takes a confirmed email address, so `POOL_MODE` needs the instance mailer. What artists put in the pool may be shown only with `open` and a profile. A listener keeps their settings, the data download and the delete button when the pool closes.
- **Two tests guard this.** One reads every page, action and route in the code and fails when one does not ask for a member; a new one has to ask, or be added to a list of public ones. It reads text, so it cannot tell whether the answer is used. The other opens every page of the app with an account that has no workspace.
- **A listener can become an artist** from the pool's settings, because an email address has one account. The account gets a workspace of its own and keeps the listener side. It counts towards a licence's limit already, so only a closed sign-up (`ALLOW_SIGNUP`) refuses.
- Listener accounts count towards a licence's account limit (ADR-0005), and throwaway email addresses are refused. The first account of an instance cannot be a listener's.

### 3. What belongs to whom

This is the written exception to "every domain table has a `workspaceId`" (CLAUDE.md §4).

| Table | Belongs to | Notes |
|---|---|---|
| `listener_profile` | the user | deleted with the account |
| `pool_entry` | the workspace | track, genres, title at that time, starts, ends, taken out (when, by the artist or by an admin with the reason), who agreed to the statement about the rights and AI, when, and which text it was, and the totals of deleted listeners |
| `pool_listen` | the user, for an entry | one row per listener, entry and day (UTC): bytes sent, for the daily limits, and the longest listen of one visit that day, whether it was a play, how far it went, and whether the totals have it already |
| `pool_reaction` | the user, for an entry | like, "I'd play it" and "Let this artist contact me", with the moment, the comment to the artist, and whether an admin deleted one; no row without any of them |
| `pool_report` | the user, for an entry | about the track or about a comment (with its words at that time): reason, the reporter's words, decision, dates. A report about a track stays without a name when the reporter leaves |
| `pool_block` | the user | why an admin shut the account out, and since when |
| `pool_chart` | the workspace | the points of a stay for the Top 10; worked out every hour, can be thrown away |

- Rows of a listener also carry the entry's `workspace_id` in a composite key, so an artist's query is still scoped by workspace. A listener's own queries are scoped by user id.
- **An artist sees numbers.** A name shows only with a comment, or when the listener pressed "Let this artist contact me". Only that button gives the artist the email address, and the text next to it says so. A second press takes the address off the artist's page. The text also says that the artist may have written it down.
- **Only the artist reads a comment.** The pool shows no comments to other listeners, so it is no place for a public discussion that somebody has to watch. A listener has one comment for each stay of a track, of at most 500 characters, and can change it while the track is in the pool.
- **A listener sees their own likes and plays** at `/pool/mine`, also of tracks that have left, which cannot be played there. "Clear my history" deletes the listening and adds it to the plain totals, as leaving does. It also takes back the points those plays gave to the Top 10. Only today's bytes stay, because the daily limit counts them, and an hourly job deletes them within two days, as it does for tracks somebody loaded and never played. Played again on the same day, the track is no second play for the artist (`pool_listen.counted`), so the button cannot raise a number. A second time that goes further does not count as "heard three quarters or more" that day. Played on a later day, the person is counted twice in the artist's totals, as after leaving. The Top 10 never reads those. A track that an admin took out, or whose artist is shut out, has no title or name in a listener's lists, because the decision may be about them; the file with their own data still has the title.
- **What a listener gave, they can take back at any time**, in the pool's settings: also after the track has left, while the pool is closed, or when they are blocked. The artist sees comments and addresses of the newest stay only, and none of a listener who is blocked or suspended. A listener never becomes a contact on their own.
- **Deleting a listener** deletes their rows, except reports, which only lose the name: they hang on the listener profile, so they also go when an artist only leaves the pool. In the same transaction their share is added to plain totals on `pool_entry`, so the artist's numbers do not go down and nothing about the person stays. Somebody who leaves and joins again can therefore be counted twice on one stay. That is accepted: it only changes the totals the artist sees, and the Top 10 never reads them.

### 4. Getting in and out of the pool

- A track gets in only when the artist presses "Put in the pool" and confirms that they made it or have the right to share it. No campaign, release date or plan does it for them.
- **People made the music** (2027-01-01, #365). Music made wholly or for the most part by AI is not allowed in the pool; AI as a small helper, like for mixing or splitting stems, is fine. The artist agrees to it in the same statement as the rights. `pool_entry.statement_version` says which text it was; another meaning is another number. A track that went in before the rule stays until its time is over, and its artist is asked at the next stay.
- **Only uploaded files.** A SoundCloud player would show the track's private address. A file on Dropbox can be replaced or removed after the artist confirmed the rights, and LinkTrack would not notice.
- **An upload may be replaced while the track is in the pool**, for example with a corrected master, and listeners get the new file. The artist confirmed the rights to the track, not to one file.
- The pool only ever sends the lighter MP3 copy, or the upload itself when that is an MP3, with whatever the artist wrote in the file's tags. A WAV, FLAC or AIFF can go in once its copy is made.
- **The written exception to private links** (CLAUDE.md §2, rule 3). A pool track has no link per person, because the artist chose to let every listener hear it. The rest of the rule stays: no public address, no downloads, an end date, and "Take out now" at any time.
- 7, 14 or 30 days. The end is a time in the database, and **every request compares it with the database's clock**. No background job is needed for a track to end on time.
- One transaction locks the workspace and checks the plan's number of tracks (Basic 1, Pro 3, Max 10) and the 30 days of rest after the last time. It closes entries that have ended, and a unique index allows one open entry per track.
- **Tempo and key** (2027-01-01, #368). The form asks for both, because DJs look for tracks that fit their set; both are optional. They are the track's own, the same as in its details, and are saved when the track goes in. `keyPlaceOf` in `src/server/domain/musical-key.ts` understands the ways people write a key (Am, A minor, 8A). A key it does not know is kept as it is, and the form says so.
- **A second chance** (2027-01-01, #364). When a stay ended by itself and fewer than 5 people played the track, it may go in again at once, one time (`getsSecondChance` in `src/server/domain/pool.ts`, `pool_entry.second_chance`). Not after the artist took it out early, not after a second chance, and not while an admin keeps it out. Listeners who left count, as in the artist's own numbers. The same transaction counts and puts in, so two open tabs get one stay, and the plan's number holds.
- Unreleased and released tracks may both be in the pool, and the page says which one it is.

### 5. Listening

- `/pool` has its own layout, needs a signed-in listener and tells search engines to stay away. Tracks have no public link.
- Audio goes through its own route, which checks the session, the listener profile, the entry and the time **for every request, and again every 2 seconds while an answer runs**, since a browser often asks for the whole file at once. The address holds only the entry's id and is useless without the session. It never leads to the stored file.
- **No downloads.** The artist reads before they confirm: *"Everybody in the pool can hear this track, and anybody who can hear it can record it."*
- A page that is already open stops playing when the time ends and gets no more audio. A few seconds the browser has already loaded cannot be called back by any website. The page throws them away.
- A play is more than 5 seconds of real listening, the rule used everywhere else (ADR-0003, note of 2026-12-22). The page reports it and the server checks it with the same rules as a listening page (`planBeacon`); a play counts once per listener, track and day. A visit belongs to the day its page was opened. One rule is looser than on a private link: the time on several tracks of one visit is not added up, because a day's row does not know the visit. Pool numbers are never mixed with the results of private links.
- **An artist's own account counts for nothing**: no play, no like, no "I'd play it". Other accounts of the same mailbox are left out of the Top 10 only.
- Limits on traffic are there from the first day: 2 GB a day (UTC) for one listener and 40 GB a day for one entry (`src/server/domain/pool.ts`). The bytes also count in the workspace's own traffic, which the admin area shows.

### 6. Genres

`track.genre` stays free text. The pool uses a fixed list in code, `src/server/domain/genres.ts`, with stable ids; names come from the translations. When a track is put in the pool, the closest genre is suggested and the artist confirms one main genre and up to two more. The list:

> Afro house, Ambient, Bass house, Breaks, Deep house, Disco and nu disco, Drum and bass, Dubstep, Electro, Electronica, Garage, Hard techno, Hardstyle, Hip-hop, House, Indie dance, Melodic techno, Minimal, Minimal house, Pop, Progressive house, Psytrance, R&B, Tech house, Techno, Trance, Other

### 7. The Top 10

**Not shown since 2027-01-01 (maintainer, #397).** The pool has few tracks and few listeners, so a place says little. The worker goes on adding up the points and nobody sees them. `CHART_IS_SHOWN` in `src/server/domain/pool-chart.ts` brings all of it back: the order in the feed (an old address with it opens "For you" until then), the places on the artist's page and in their numbers, and the notices. Notices about a place are not made meanwhile, and the ones there are wait unseen and uncounted. With it, "Clear my history" has to say again that it takes back the points that somebody's plays gave. What follows describes the Top 10 as it is when it shows.

Points per **listener**, not per play, over the last 7 days (today and the six days before, in UTC). A listener who played a track gives it 1 point, 1 more for hearing three quarters or more, and 2 more for a like or "I'd play it". A track needs 5 different listeners. With equal points, the track that joined later is first. A plan never changes a place, and "How the Top 10 works" says so.

- **Left out:** the track's own workspace and other accounts with a mailbox they sign in with or send from, addresses that are not confirmed, accounts younger than a day, suspended accounts, and every account of a blocked mailbox. Accounts of one mailbox count together as one listener. For this, everything after a "+" is dropped on every domain (`voterMailboxOf`), which is stricter than for storage: here a mistake only makes two people count as one.
- **What the server can check, and what not.** The page reports a play and how far it went. The server checks that this much time has passed since the page was opened and that it sent that listener some sound of the track, not that somebody listened. Somebody who makes five mailboxes, or owns a domain where every address reaches them, and waits a day can still give a track points. An admin can block those accounts.
- **The worker works the points out every hour** (`src/server/jobs/pool-chart.ts`). The points of a listener do not depend on the genre, so one number for each stay is enough, and the places come from it when somebody looks. A track that left the pool is therefore in no list at once, and the others move up.
- The artist sees the track's place among all genres and in each of its own, up to the tenth.

### 8. Reports

- Every track and comment has a **Report** button from the day the first track is in the pool. Listeners report tracks. Only the artist reads a comment, so only the artist reports one. The admin area can take out, put back, and block an account from the pool.
- The person who reported gets a confirmation and the decision by email. The artist gets the reason and how to object, by email and on the track's page. The artist never learns who reported. A new report sends the admins an email.
- **"This sounds made by AI"** is a reason of its own (#365). No number of reports takes a track out: an admin listens, and the admin page says that the sound proves nothing and that the artist can be asked first. There is no program that detects AI music: it is never certain, and it would send unreleased music to another company.
- One open report per listener and track, and at most 10 a day for one listener (`src/server/domain/pool-reports.ts`).
- **A decision is about the track, not about one stay.** A report may be read after the stay it was about, when the track is in the pool again. A track an admin took out cannot go in until an admin puts it back; its old end stays.
- An admin can play a track only when somebody reported it, and nothing else of an artist's music.
- **A block is about the account.** Its tracks leave at once, it cannot put any in and it cannot listen. The rest of LinkTrack keeps working. An artist who uploads the same file as a new track gets around the first decision; the block is the answer to that.
- **The artist can always say no.** While a track is taken out, they can close its stay, and then "Put back" does not make it heard again.
- **A deleted comment** is gone for the artist, and the listener cannot write another one on that stay of the track. They get the reason and a way to object by email. The report keeps the words as they were reported, until the listener leaves. Somebody who leaves the pool and joins again could write once more; a block is the answer to that.
- `POOL_MODE` needs `SUPPORT_EMAIL`, so that everybody a decision is about can answer it.
- The EU's Digital Services Act asks this of every hosting service (Articles 16 and 17). The exception for small companies in Article 19 covers another section. This is our reading, not legal advice.

### 9. Opening step by step

- One setting, `POOL_MODE`: `off` (default), `testers` or `open`. While it is off, `/pool`, the listener sign-up and "Put in the pool" do not exist, so each step can be merged without artists seeing it.
- While it is `testers`, an admin adds and removes people in Admin → Testers (2027-01-01, #349; one list for every feature that is being tried since #426), and the addresses in `POOL_TESTERS` count too. `pool_tester` is a platform table and holds addresses, because people are added before they have an account; an address goes when an admin takes it off or when its account is deleted. The admin log names the row, never the address. LinkTrack writes to nobody: the admin tells them.
- `open` needs two things first: the published privacy page and terms cover listeners and the pool, and reports are being answered. From then on the home page and `/sign-up` have two doors, "I want to send my music" and "I want to hear new music" (2027-01-01, #371), and the sign-in page has a line about the pool. A listening page whose reader answered has one line to the listener sign-up (2027-01-01, #372): nothing about them goes along, nothing is counted, LinkTrack writes to nobody about it, and the artist can turn it off on every plan. So every text that says there is none changes with it: the README, `docs/WHY_LINKTRACK.md`, and in `src/i18n/messages/en.json` the features page and "How to send unreleased tracks to DJs and labels".

## Decided by the maintainer (2026-12-26)

1. Everybody with a free, confirmed listener account may listen.
2. Tracks at a time: Basic 1, Pro 3, Max 10.
3. Unreleased and released tracks, clearly labelled.
4. The maintainer answers reports.

On 2026-12-29 the maintainer added:

1. The pool opens without a lawyer reading the terms first.
2. Reports are answered within 3 working days, and a track is taken out at once when a report looks right.
3. Listeners are at least 16.
4. The genre list above, with Minimal house added to the first proposal.
5. The pool starts with `testers`, before it opens to everybody.

On 2027-01-01 the maintainer added the rule about AI music (#365): not allowed when AI made all or most of it, fine as a small helper.

## Consequences

- An artist notices nothing until the pool opens. Private links work without an account, as before.
- "Has an account" no longer means "is an artist". Counts of artists and plans must ask for a workspace.
- Two kinds of scope live side by side. A reader has to know which tables belong to a person; the table above and the test over all pages guard this.
- Running a pool is daily work: reports, blocked accounts and traffic.
- Anybody who hears a track can record it. LinkTrack says so instead of promising protection it cannot give.

## Alternatives considered

- **A separate account table for listeners.** A clean split, but a person who does both would need two passwords, and sign-in, two-step sign-in and password reset would exist twice.
- **An empty workspace for every listener.** No change to `requireMember`, but every listener would open an artist app they do not need, count as an artist on a plan, and look like one in the admin area.
- **A `type` on the account.** Simple to check, wrong for people who are both, and it can disagree with what the account really has.
- **A pool without accounts.** The least effort for listeners, but likes and the Top 10 could not be trusted, and unreleased music would be open to anybody.
- **Invited listeners only.** Safer, but the maintainer wants artists to be found by people they do not know. The `testers` setting keeps this way for the start.
- **A background job that takes tracks out.** A late or stopped job would leave a track open after its time. The clock in the query cannot be late.
