# ADR-0008: The pool as a feed, with messages and downloads

- **Status:** Accepted
- **Date:** 2026-12-31
- **Deciders:** maintainer
- **Changes:** ADR-0007, sections 3 (comments, who sees numbers), 4 and 5 (downloads) and 8 (reports about comments). Everything else there stays.

## Context

The track pool (ADR-0007) is a list of players with 20 tracks on a page. The maintainer wants people who come to the pool to get a page like the short-video feeds they know: one track fills the screen, a swipe brings the next one, and it plays by itself. They also asked for downloads that the artist allows, a chat in place of the single comment, notifications, and three of a track's numbers in the feed.

Three rules of ADR-0007 stand in the way: no downloads, one comment that nobody can answer, and numbers that only the artist sees. This record says what replaces them.

## Decision

### 1. The feed

- `/pool` shows **one track per screen** and replaces the list. New, Top 10, Ending soon and Genre stay. (The Top 10 does not show since 2027-01-01, in the feed, the numbers or the notices: ADR-0007 section 7.)
- **The track you see is the one you hear.** The first sound needs a press, because browsers ask for one. After it, a track starts when it stands still, and the one before it stops at once.
- The same two `<audio>` elements play every track: one is heard while the other has the next sound ready. Phones let only an element that was pressed once start by itself, so the first press starts both.
- **Tracks the listener has not heard come first**, and the end of the feed says so. More tracks load before the end is reached. The page asks for what follows the last track it has, not for a page number, so nothing repeats or is left out while tracks come and go.
- "Not for me" takes a track out of this listener's feed. It says nothing to the artist and gives the track no bad mark. The settings bring hidden tracks back.
- **The pool has the bars of the artist's app** (since 2027-01-01, #374): the tab bar and the top bar on a phone, the sidebar on a computer, in the same place and of the same size. Only what is in them changes: Feed, Inbox, Saved and Listener account (until #431: Pool, Inbox, My tracks and You). The first is not called "For you", which is one of the lists at the top of the feed. In the artist's app, the way in is a Feed button beside the picture on a phone and above Help on a computer, with the number of new messages and notifications; in the pool, the way back to "My music" stands in that spot. The picture opens one menu (#404): the same for an artist on both sides, and for a listener without an artist side their settings, light or dark, and signing out. **An artist who also listens has two accounts, one press apart** (2027-01-02, #442): both are in that menu and in the sidebar, and on a phone a switch "Artist" / "Listener" stands right under the top bar in both. An artist who never listened sees both too while a pool is there for them, and the listener account then asks who they are. The listener account of an artist has only what belongs to listening; the password, two-step sign-in and notifications count for both sides and are in the artist account. Before, the pool had one bar of its own at the top, which felt like another app.
- `?track=` opens the feed at one track. A track that has left says so.
- **Tempo and key are a filter that the listener sets** (2027-01-01, #368). They type what they are playing, and the feed leaves out what does not mix with it: up to 5% faster or slower, also at half or double tempo, and the same or the next place on the wheel of keys (`src/server/domain/pool-fit.ts`). It is offered from 10 tracks on that say both. It is in the address and nowhere else, it is never a part of the order "For you", and it leaves the Top 10 alone, which is the same for everybody.

### 1a. The order "For you" (2026-12-31, #333)

- The pool opens with **For you**. New, Top 10 and Ending soon stay next to it.
- A place comes from two things: how well the genres of a track fit what this listener picked and stayed with, and how much further than usual other listeners got with it. "Usual" depends on whether the track fits their genres, so a swipe by somebody who does not like the genre hardly hurts it. It is the average of what people in this pool really did, and begins with a guess that weighs as much as 50 listeners. Ten usual listeners are added to the real ones, so one like puts nothing on top.
- **The 5th of every 10 places belongs to a track that fewer than 5 people had on the screen**, the most urgent one first. An artist never comes twice in a row while there is another track. Known tracks come last.
- Who counts is the same as for the Top 10. No plan, payment, name or role is in the rules, and the page explains them at the end of the feed.
- **It reads whole days before today (UTC), at most 30, and nothing of today.** So the order stays the same all day. The worker adds it up after midnight (UTC) and stores one row of totals for each track, without names (`pool_feed_totals`, 2027-01-01, #353), so no listener waits for it. Until it is done, the totals of the day before count. What somebody had on the screen today moves to the end for their next visit.
- New data: `pool_listen.shown` says that a track played on somebody's screen for at least a second. It is deleted after 30 days, with "Clear my history" and with the listener side, and it is in "Download my data". No artist sees it.
- **A switch in the listener settings turns the learning off.** Then only the picked genres count, `shown` is not stored, and what was stored of it is deleted.
- Not used: the sound itself, the time of day, who follows whom, or anything from the artist app.

### 1b. Finding a track again (2027-01-01, #366)

- **"Saved" has one row for each track** (it was called "My tracks" until #431), whatever the listener did in how many of its stays. Its lists are All, Kept, Liked and Played. The list, the search, the order and the page are in the address.
- A track that is in the pool has its cover, tempo and key there, and a press opens it. **Once it has left, only its title and the artist's name show**, as before, and a search finds it by those two alone. Nothing is copied to keep it longer: that is the promise to the artist.
- The title is that of a stay the listener knows. A later stay counts only while it can be heard, because its title may have been there for a minute, by mistake.
- A key is free text, so the search and the order read "8A", "1m" and "A minor" as the same key. They go around the wheel, where neighbours mix well.
- **"Keep"** is in the track's menu. It saves the track for the listener alone and is not a like: no artist sees it, also not as a number, it earns no points, sends no notice and does not change "For you". It goes on only while the track can be heard, holds for later stays too, and always comes off. "Clear my history" leaves it.
- The page reads at most 1,000 tracks, those kept and liked first, and shows 50 at a time.

### 1c. The artist behind a track (2027-01-01, #367)

- **A press on the artist's name opens a window** with their picture, their words, their links and their other tracks that this listener can hear now. The music goes on.
- **It is off until the artist turns it on**, in their profile settings, where they see the same card first. Changes to the profile show at once after that.
- **Two names are never connected.** It opens only from a track that carries the name of the profile: one without a name of its own, or with that same name. A track under another name leads to nothing and is not in the list, and the settings say so. A name with a second artist in it counts as another name.
- The list leaves out what this listener put away with "Not for me". No number says how many tracks were there before, nobody can follow an artist, and no search engine gets any of it. The signature for messages never shows.
- A blocked chat changes nothing here, as it changes nothing in the feed.

### 2. The 45 seconds

- The feed plays **45 seconds of each track**, and plays them again until the listener swipes. This is called the **short**. A switch says **Short / Full track**, and the full track goes on from the same moment.
- Each stay stores where its 45 seconds start. The artist picks it when the track goes in and may change it later. The first offer is the track's best moment, and without one the loudest 45 seconds of its waveform. A track of 45 seconds or less plays whole.
- **The 45 seconds are a file of their own**, made by the worker, so they start at once and cost little traffic. Until the file is there, or when it cannot be made, the server cuts them out of the MP3 copy for each request, at the start the artist chose and at no other. It finds the place by the length of the sound's own frames, not by the length the artist's browser told. The file goes when the stay ends.
- **Hearing the 45 seconds again adds nothing** to how far somebody got: each part of a track counts once. A play stays more than 5 seconds of real listening. "Went on to the full track" is a number of its own: more than 5 seconds heard of the full track, and not only of the short.
- The points of the Top 10 do not change. The extra point needs three quarters of the **whole** track.

### 3. Numbers in the feed

- **Every listener sees three numbers** of a track: how many people listened, liked it and would play it. They show from 5 listeners on. Below that, the feed says that few people know the track.
- **Everything else is for the artist**, on their own tracks: how many went on to the full track, how many heard three quarters of it, and who listens by role (DJs, producers and so on), never by name. A role with fewer than 3 people is counted under "others". Places in the Top 10 stay visible to every listener, as before.
- **The artist sees where people stop** (2027-01-01, #369): how many heard each part of the short, and of the full track for those who went on to it, from 10 people on. Everybody is added once, when they go on to something else for the first time; 5 seconds or less is no listen, and what they jumped over is not heard. `pool_curve` keeps the totals. A listener's own row says only which curves they are in, never which parts they heard. Other 45 seconds, another upload and another stay start a new curve.

### 4. Messages

- **A chat between one listener and one artist** replaces the comment. The listener starts it, from a track that is in the pool. It goes on after the track has left.
- An artist cannot write first to somebody who only listened. A question for a download counts as a start.
- Text only, 500 characters. No files and no pictures. Links to this LinkTrack can be pressed; other addresses are plain text.
- **At most 3 messages in a row without an answer**, and at most 20 new chats a day for one listener.
- The artist sees the listener's public name and role. The email address shows only after "Share my email address", and a second press takes it back. Then the artist can save the listener as a contact. Nobody becomes a contact on their own.
- An artist can turn messages off for a track.
- Either side can block the other: nobody can write in that chat any more, and no notification is sent about it.
- **An artist's block outlasts the chat.** It is kept beside it (`pool_chat_block`: the workspace, the account and the time, nothing else), because the chat goes when the listener leaves the pool and 12 months after its last message. Somebody who leaves and joins again with the same account cannot write to that artist. Once the chat is gone, the artist has no place to lift the block, so it stays until the account or the workspace is deleted. Accepted: an account without a workspace is deleted when it leaves, and its block with it, so that person can sign up again and write once more. Remembering who they were would mean keeping the address of somebody who asked to be deleted.
- Either side can **report** a message. The report keeps the words and what was written just before. An admin reads a chat only through a report, and only that part of it. An admin can delete a message, as with comments until now.
- An account that is blocked from the pool can read its chats and not write.
- A chat goes with the listener side, with the artist's workspace, and 12 months after its last message.
- Comments and "Let this artist contact me" that exist today become chats.
- An artist without a listener side can read and answer in the inbox, but not listen.

### 5. Notifications

- They are in the inbox, next to the messages: the artist said yes to a download; a track you liked leaves within a day; your track reached the Top 10; 10, 25, 50, 100, 250, 500 or 1,000 people listened to your track; your track's time is over.
- A question for a download is a message in the chat, so it counts there as unread and is not a second notification.
- The steps count only people who are listeners now and still have their listening. The number on the track page also has those who left or cleared it, as totals without names, and one person who clears and plays again every day adds one there each time. So the news of a step may come later than the number on the page.
- **A track you liked is out now** (2027-01-01, #363). The artist says so on the release day form, where the box is off, and sees how many people it reaches and the words they get. Nothing goes out without that yes, also not for release days that were set before. It goes to people whose like or "I'd play it" stands, and not to those who put the track away with "Not for me", may not use the pool, or have a block between them and the artist. An open report about the track is decided first.
  - Listeners read the title and the artist's name as they stood on the form (`pool_out_now`). A working title from after the yes stays with the artist, as with every track that has left the pool.
  - The worker tells everybody about one track at once, within five minutes, and writes down how many they were. That number stays whatever happens to the date, so nobody is told twice. "Not out yet" takes the yes back; the notice is then not shown until the track is out again with a new yes.
  - The same yes puts the store buttons into "Saved" of everybody who has the track there. They are plain links, and LinkTrack counts no press on them.
- Each one is stored once, belongs to one person and is deleted after 60 days.
- **One email a day at most**, only when a message or a question for a download waits unread, with numbers and no words from the chat. It can be turned off in the inbox and with a link in the email.
- An open chat asks for new messages every few seconds while the page is in front. Notifications on the phone's lock screen are not part of this.

### 6. Downloads

- The artist decides for each track: **ask me each time** (the default), everybody in the pool, or nobody. It can be changed at any time and counts from then on.
- A track that can be downloaded shows a Download button in the feed. When the artist wants to be asked, the button is in the track's menu, which has one row for each thing to do: ask for a download, share, not for me, report.
- The artist picks the file: the upload as it is, or the MP3 copy.
- **A download always comes with a name.** The artist sees who asked, who downloaded and when, and the page says so before the press. "An artist sees numbers" stays true for listening.
- **The copy is marked** as that listener's, in the same way as downloads of private links (`docs/marked-downloads.md`), so the leak finder can name it. As there, a file that could be marked is marked or not sent.
- "Not now" is not told to the listener. A yes may still come after it.
- Downloads stop when the track leaves the pool. At most 20 a day for one listener.

How it is built (2026-12-31, #326):

- **A question is a message** (`pool_message.asks_download`) with a few words or none, once for each track and chat. Blocks, reports, the unread number, the daily email and the 12 months of a chat hold for it without more rules. It follows the limits of messages: 3 in a row and 20 new chats a day. "Allow" is an answer, so the listener can write again; "Not now" is not, because the listener would notice. It can be asked also where the artist takes no messages about the track, because "Ask me each time" invites it.
- **A yes stays** while the track is in the pool. The artist ends it with "Nobody", with a block, or by taking the track out. A block by either side ends downloads and questions between the two.
- **The MP3 copy is the start**, and the upload leaves only when the artist picks it. A Dropbox link of the track is never used: the artist put in what the pool plays.
- **The first day and the promise of section 8 hold here too.** The 20 a day are counted by the UTC day, apart from the full tracks. The place is taken in the database, under a lock on the listener, after the copy is ready: a copy that fails costs nothing, and several presses at once cannot pass the limit. Going on with a download that broke off does not count again.
- **Everything that is not allowed gets one answer**: a track that left, one that never was, no yes, a block, the first day, the limit. The page asks separately for what concerns the listener's own account.
- **The address of the file** is signed, works for a few minutes, and only for the account that pressed. Every request for it asks for the permission and the blocks again, also while the file goes out.
- **Leaving the pool** deletes who downloaded what. The artist keeps a number of people who have left. The mark stays, without the account and without times, so that the leak finder can still say that a copy came from the pool, from somebody who left. This is another choice than for private links, whose marks go with the link: here the listener decides to leave, and that must not make a copy untraceable to the pool. The track or the workspace takes the marks along.
- **"Clear my history" keeps downloads.** They are the artist's record of who has the file, and the page says so. They go after 12 months, or when the listener leaves. After 12 months the times beside the mark go too; the mark stays with the account.
- **One copy at a time for each listener.** The server makes all marked copies in one queue, also those of private links, so nobody may fill it.
- Leaving and joining again starts the day's number again, as with the limits for listening. Accepted: without a workspace the account is deleted, and a new one waits a day.

### 7. Sharing

- "Share" gives the address of the track in the pool, `/pool?track=…`. Somebody without an account gets a page to join for free that names **neither the title nor the artist**, and it plays nothing. After joining they land on the track. Previews in messengers say only that it is a track in the LinkTrack pool.
- LinkTrack counts no shares: a press on Share does not prove that anything was sent.

### 8. The full track (2026-12-31, #336)

- **Every listener may play the full track** (maintainer decision, 2026-12-31). Nobody asks the artist first. The pool plays an MP3 at 128 kbit/s that is made for it (see below), and never the original.
- Nothing can stop somebody from recording what they hear, and the text an artist agrees to keeps saying so. The rules below keep the pool to listening: copying it is limited, against a promise and visible.
- **40 different full tracks a day** for one listener. A track they already have open goes on, and the shorts go on. An account hears only the shorts on its first day. A short never comes out of the full track in the browser: asking for the full one is refused, whatever the reason.
- **A promise once**, before the first full track: not to record it and not to pass it on. The time and the version of the text are stored; another meaning asks again. The player shows the listener's own name, to nobody but them.
- **An admin sees accounts that got at least 20 full tracks in 30 days and played less than half of them.** Nothing happens by itself. For this, the size of what was sent of a track nobody played is kept for 30 days instead of 2. "Clear my history" ends that: it deletes earlier days at once, and what is left within two days.
- **Not used: sending the sound slowly.** It was built and measured on 2026-12-31. Chrome plays nothing before it has about a minute of an MP3, so every limit that slows a copy down also makes listeners wait after a reload or a jump. It would only turn seconds into two minutes for somebody who copies a track, and the number of tracks in a day limits them more.
- **Full tracks play at 128 kbit/s** (maintainer decision, 2026-12-31, #346). A browser loads about a minute of an MP3 before it plays anything, so a lighter file is heard sooner: on a connection of 4 Mbit/s after 2.2 seconds instead of 5.1. The worker makes the copy from the upload when the track goes in, and deletes it when the track leaves. An upload that is an MP3 of 128 kbit/s or less plays as it is. Private pages and downloads keep their quality.
- **The short is 128 kbit/s too**, instead of 192. A browser loads a short whole before it plays it, so it is heard a third sooner, and the sound does not get worse at the step to the full track. The price is a little less detail in the highest sounds while somebody chooses a track. Shorts that were made at 192 stay as they are.
- **Every address of a sound names one file.** Until the copy is there, or when it cannot be made, the pool plays the MP3 that private pages have. A page that opened before then goes on with that one for 3 hours, the longest a track may be. After that, or when the copy is gone, the page asks for the track again and goes on at the same second. So no listener ever gets the pieces of two files as one.
- The two limits that count bytes a day stay as they were: they are there for the cost of the traffic, which is the same for each byte. A full track counts for the day from 400 kB on instead of 1 MB, which is 25 seconds as before. Chrome loads 1.02 MB of the lighter copy before it plays, so asking for a track counts it.
- Not part of this: a personal mark in the sound that is played (#337). No page says that there is one.

## Steps

Each step is a pull request of its own and stays behind `POOL_MODE`:

1. The 45 seconds and the artist's choice of them.
2. The feed, its numbers and the Pool button.
3. Messages and notifications.
4. Downloads and questions for them.

The published privacy page and terms must cover messages, names with downloads and numbers in the feed before `POOL_MODE=open`.

### Who the new data belongs to

ADR-0007 §3 lets what a listener does in the pool belong to a user instead of a workspace. The same line holds here: a listener's hidden tracks belong to **their user**, and a notification belongs to the person it is for, on either side. A chat, a question for a download and a download belong to **both sides**: the row carries the artist's `workspaceId` and the listener's user, and each side reads it only through its own.

### Downloads stay off unless the artist says yes

ADR-0007 §4 allowed the pool because it gave no files. That is replaced: a track in the pool can leave as a file, and only after an answer from its artist, to one person or for everybody. "Ask me each time" is the start and gives nobody a file by itself, so CLAUDE.md rule 3 holds. It holds for tracks that are in the pool when this ships as well: a question is a message, which their artist could get before. Where the artist had turned messages off, it starts at "Nobody".

## Consequences

- Listeners and artists can talk, so somebody has to read reports about messages. The answer time stays 3 working days.
- LinkTrack stores private messages for the first time. They are in the listener's own data download, never in a log, and an admin sees none without a report.
- A track in the pool may now leave it as a file. The mark tells whose copy it was; it does not stop anybody.
- More files on the disk: the 45 seconds of each stay, a copy of its full track at 128 kbit/s (about 1 MB a minute), and a marked copy for each person who downloads, made when they ask and kept for a day. With "everybody may download" that can be one full-size file per person, so the disk needs an eye when a track is popular.

## Alternatives considered

- **Keeping the list next to the feed.** Two pages with the same tracks to build and to explain.
- **Starting every track at its beginning.** Simple, but electronic music often begins with a minute of drums, and people swipe after seconds.
- **Going on to the next track after 45 seconds.** Good without hands, but it takes away the moment in which somebody decides to hear the whole track.
- **Cutting the 45 seconds out of the light copy at each request.** Saves a file, but a phone then needs several requests before the first sound.
- **Comments with answers under a track, for everybody to read.** A public discussion about unreleased music that somebody has to watch.
- **An outside chat service.** Gives private messages and names to a third party.
