# ADR-0012: Private pools have tables and an access rule of their own

- **Status:** Proposed
- **Date:** 2027-01-01
- **Deciders:** maintainer (private pools, their design and the plan limits); the rest is a proposal with the pull request
- **Adds to:** ADR-0003 (every domain table is scoped by workspace), ADR-0007 (listener accounts) and ADR-0008 (the pool as a feed)

## Context

An artist wants to share new music with a circle: a crew, the DJs of a label, friends who produce. The track pool is for every listener, and a campaign is one message to one person. A **private pool** is between the two (#400). Only people who were invited hear it, and they can add music of their own.

Two mistakes would hurt people. A track of a private pool could show up where everybody looks: the feed, a number, a chart, a notice. And somebody who was never invited, or who was taken out, could still hear it. Most of this music is not out yet.

The track pool has more than twenty queries that read `pool_entry`, and each new feature adds one. A private pool is also the first thing that people of several workspaces own together.

## Decision

### 1. Tables of their own

A track in a private pool is **not** a row of `pool_entry` with a mark on it. It is in another table, which none of the queries of the track pool read. So a track cannot get out through a query that somebody forgot to change, today or in a year. It also has little in common with a stay in the track pool: no end, no genres, no short, no chart, no second chance.

| Table | Belongs to | Notes |
|---|---|---|
| `private_pool` | the workspace whose plan it came with | name, who may add tracks, who made it |
| `private_pool_member` | the user, in a pool | one row while they are in it, whether they are a manager, who invited them and for whom that link was |
| `private_pool_invite` | the pool | one open link: its hash, who made it, for whom, and until when it works. Joining deletes it |
| `private_pool_taken_out` | the user, for a pool | that somebody was taken out, and when. Only joining reads it |
| `private_pool_track` | the workspace of the track | which pool, who added it and when, the statement they agreed to, and which file people there may download |

Three more come with the steps that need them:

- **Plays** and **downloads** hang on the **artist's track** and on the listener, not on the track's place in the pool. Any manager can take a track out, and would delete the proof that they heard it.
- **Likes** hang on the **place of the person** and on the track's place, both with the same pool id: `(pool_id, user_id)` and `(pool_id, track_id)`. They go when either of them goes, so nobody stays on show in a pool they left.

**The written exception to "every reference carries its workspace".** `private_pool_track.workspace_id` is the workspace of the **track**, so an artist's own queries stay scoped as everywhere. The pool can be another workspace's. One reference, from the track to the member who added it, goes by pool and user alone, and leads to the pool as well. `schema.int.test.ts` names it. The two references of a like will be the only others.

### 2. One rule

Somebody hears a track of a private pool when **all** of this is true at that moment, by one query in `src/server/repositories/private-pool-access.ts`:

1. They have a row in `private_pool_member` for that pool.
2. They, whoever made the pool and whoever added the track **take part** in private pools: the setting, the list of testers, a confirmed address, and an account that is neither suspended nor blocked from the pool. So nobody's music plays on where they cannot see it any more.
3. Whoever added the track is still in the pool and still belongs to the workspace of the track, whose owner is not shut out either.
4. The track is not archived and has a file that can be played.
5. No decision of an admin stands against the track. One that was taken out of the track pool, because it is somebody else's for example, is silent here as well. Nothing goes the other way: an admin does not learn that it is in a private pool.

- Everything that somebody **in a pool** sees or hears of it starts from this query: lists, pages, sound, pictures, numbers and notices. None of them has a condition of its own about who may see something.
- Three things are for somebody else and have a condition of their own: the page behind an invitation (section 3), the artist's list of who listened to their track (by the workspace of the track), and "Download my data" (by the account; section 5).
- `private-pool-access.test.ts` names the files that may touch the tables, and fails for any other.
- It is asked for every request, and again every 2 seconds while sound runs. Nothing about it is kept in the session or in an address.
- The id of a pool or a track is no secret and opens nothing. **Everybody else gets the answer of a pool that never was**, with the same status and words.
- The address of a file is never given out. What is sent to listen is what a listening page sends: the lighter copy of a WAV, FLAC or AIFF, never the file itself, and an MP3 as it was uploaded. A download is a permission of its own (section 5).
- **Limits from the first sound on.** The step that sends sound also counts what each person got of each track on a day (UTC), and stops at two daily amounts for that person: of one track, and of all of them together. The track pool also has one for a track over all people; a private pool has at most 200 of them, and each has their own limits. Its first day with shorts alone does not apply either: the person was invited.
- Two things never ask the rule, because nobody may be kept from them: leaving a pool, and taking out a track of one's own.

### 3. Getting in

- Only by an invitation. There is no list of pools, no search and no way to ask for a place.
- A link has 128 random bits, and only its hash is stored, as with a listening link (ADR-0003). Whoever made it sees it once.
- **One link lets one person in.** It works for 14 days and can be taken back. Two people who press at once do not both get in.
- **An invitation has a rule as strict as the one for hearing**, one query for the page and for joining. It counts while it is open and in time, whoever made it is in the pool and may invite **now**, they and whoever made the pool take part (section 2), and the pool takes new people (section 6). Everything else gets one and the same answer, the one for a link that never was.
- A link that is over is deleted, with the name on it, and so is the note that somebody was taken out once no link from before can still work, which is after the same 14 days.
- **Somebody who was taken out does not get back in with a link from before.** Their account needs one that was made after that. They could still use another account, so whoever takes somebody out reads how many links are open and can take them back.
- Whoever makes a link can write for whom it is. The maker and the managers see later "came with the link for Tom that Maya made", so a stranger with a forwarded link and a familiar name is noticed.
- Before they join, a person reads who invites them, the name of the pool, and how many people and tracks it has. No title, no names of other people, no sound. They also read what others will learn about them (section 5).
- What a messenger or a search engine gets is the same for every link, alive or not, and names neither a person nor a pool. The address is treated like a listening link: a rate limit, no referrer, not listed, and hidden in logs.
- For somebody who is in the pool already, a link leads into the pool and stays unused.
- Joining needs a listener account with a confirmed address, which can be made wherever private pools are there for that address, also without the track pool. It asks for the promise of the track pool: not to record what they hear, and not to pass it on.

### 4. Who may do what

| | Made it | Manager | In it |
|---|---|---|---|
| Hear, like, see who is in it | yes | yes | yes |
| Add a track | yes | yes | when the pool allows it |
| Take out a track | any | any | their own |
| Invite, take back an invitation | yes | yes | |
| Take somebody out | anybody | people who are not managers | themselves |
| Name managers, rename, change who may add, close | yes | | |

- Whoever made the pool cannot leave it. They can close it.
- **Taking somebody out deletes their row.** The rule has no row to find, so the next request gets nothing and running sound stops. The tracks they added and the links they made go with them, in the database itself, because both point at the member.
- A manager who is a manager no more loses the open links they made, in the same transaction.
- Somebody who leaves the listener side or deletes the account goes out of every pool, and the pools they made close. They read that before they confirm.
- A track is added only by an artist, from their own workspace, after the same statement about rights and AI as in the track pool. Nothing else puts one in.
- A track may be in the track pool and in private pools at the same time.
- **A place in a private pool has no end**, so an artist forgets it. The track's page names the private pools it is in, each with "Take out". Replacing its file says who will hear the new one, and that it can be downloaded where that is open. Archiving a track takes it out of every private pool, so that restoring it a year later does not play it to an old circle.

### 5. What each side learns

- People in a pool see each other's listener name and role, and who of them likes a track. Nobody sees an email address.
- **Nobody reads who added a track**, except for that person. The track carries the artist's name. An artist may use a second name that nobody should connect with them (ADR-0008, section 1c), and "added by" would do exactly that.
- The artist of a track sees who listened, how far and when. That stays when the person leaves or is taken out, and when the track is taken out, or hearing everything and leaving would hide it. It goes with the track and with the person's listener side.
- **Before they join, a person reads both**: what the people in the pool see, and that the artist of each track sees by name how far they listened, also after they left.
- "Download my data" has what somebody heard in a pool they are in. For one they are not in any more it says the day and how far, without the track: the title may have changed since to one that nobody knows yet.
- **What is new** is told by number alone: at "Private", at each pool in the list, and on a phone with notifications on, which has a switch of its own for it. A track is new until somebody has the pool in front of them.
- **Downloads are off, and the artist opens them for one pool at a time**: nobody, the MP3, or the file they uploaded. They say it when they add the track, and change it on the track's page, also for a pool they cannot open any more. It counts for everybody in that pool. Nobody asks for a download there, and there is no first day to wait for, as in the track pool: these people were invited by name, and gave the promise when they joined. What is the same: a copy of their own with its mark, 20 a day, none for somebody on either side of a block, and the rule of section 2 is asked when the copy is ordered, when it is counted, and while the file goes out. The numbers of the two kinds of pool stay apart, also that of the day. Before the press a person reads that the artist sees their name. The artist reads who downloaded, when and how often, for 12 months, and nobody else in the pool does.
- **People write to the artist of a track from a private pool.** It is the same chat as from the track pool, one for each listener and artist, with the same limits, blocks and reports, and it needs no track pool. A chat shows the name of the artist's profile, so **a track under another name has no "Message"**: it would lead from one name to the other. A longer name with the profile's in it is another one. With a second artist beside it the name still counts here, unlike for the window in ADR-0008, section 1c, because it is on the track in full. A message keeps the track it was written from, not the pool. A listener reads the title only while they hear the track in some pool, as in "Download my data", and while it still has that name.
- Nobody outside learns that a pool exists: not from the track pool's numbers, not from an artist page, not from a notice on another person's screen.

### 6. Plans

- Making a pool comes with Pro (1 pool, up to 50 people) and Max (5 pools, up to 200 people each). The one who made it counts as one of them. Joining and adding tracks is free on every plan.
- The limit belongs to the workspace that made the pool. It is checked when somebody is invited (people and open invitations together) and again when somebody joins.
- **Locks, always in this order.** Making a pool locks the workspace, as putting a track in the track pool does. Inviting, joining, taking out and closing lock the pool first, and only then touch people or links. Leaving the listener side, which closes pools and gives up places through the database, locks those pools first as well. A join that is refused leaves the link as it was.
- **When a plan ends nothing is taken away.** The pool stays and can be heard, and people and tracks can be taken out. Nobody new comes in and no track is added. With more pools than the plan has, the oldest ones go on as before and the others rest like this.

### 7. Who has it

`PRIVATE_POOLS` is `off`, `testers` or `open`, as with "Sent to you" (ADR-0011): with `testers`, platform admins and the people an admin chose in Admin, Testers. It was `off` until the step that made a pool usable, and is `testers` since. It does not need the track pool: a private pool is there for somebody to whom the track pool is not open.

Turning it off closes every private pool at once, through the same rule. Nothing is deleted.

### 8. Where it is

**Private** is a place of its own in the bar of the pool, next to the feed, with a list of somebody's pools and the way to make one. The first drawing had a strip on top of the feed instead ("Everybody", then the names of the pools). The feed fills the whole screen of a phone, so the strip would take its height from the picture of every track, also for people without a private pool. A private pool also has people and settings, which a feed has no room for.

Somebody who has private pools without the track pool finds them where others find the pool, and `/pool` leads there.

## Consequences

- A track of a private pool cannot show up in the track pool, because nothing there reads these tables. The price is that some things are built twice, such as a list of tracks with a player. Parts that know nothing about who may hear are shared: the player, the sending of a file, the counting of a play.
- There is one query that decides who hears unreleased music of other people. Whoever changes it changes that for every pool. Its tests ask as an outsider first (`src/server/repositories/private-pool-access.int.test.ts`), and every later step adds its own ways out to them.
- A member can still record what they hear, as with every listening link. The promise, the lighter copy and the list of who listened are what there is against it.
- Who made a pool (`maker_id`) is whoever runs it now. Today that is one person for each workspace. When a label has several, it can be handed to another of them without a new table.
- Support cannot look into a private pool. An admin sees a track only when somebody reports it, which comes with step 4 of #400. Until then a person can write to the contact address.

## Alternatives considered

- **A `group_id` on `pool_entry`.** Less to build, and the sound, the chats and the downloads would work at once. Every query of the track pool would need "and not in a group", and one that forgets it gives unreleased music to everybody. A condition like that is easy to forget and hard to notice.
- **A view or row-level security on `pool_entry`.** It would close that hole in the database, but the app uses one database role, and both are invisible to somebody who reads a query.
- **A campaign with many recipients.** Each person would have a link of their own, and nobody could add a track. That is what a campaign already does.
- **One link for everybody in the pool.** Easier to send in a group chat. Whoever passes it on lets strangers in, and the artist would not know who.
- **Keeping the row of somebody who was taken out, with a date.** Every query would need to leave them out. A table of its own, which only joining reads, remembers the same.
- **Ending every open link when somebody is taken out.** No memory needed, but thirty people who were invited yesterday would need a new link.
