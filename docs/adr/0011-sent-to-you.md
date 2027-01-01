# ADR-0011: "Sent to you": promos are found by the confirmed email address

- **Status:** Proposed
- **Date:** 2027-01-01
- **Deciders:** maintainer (the list, its design, and that it comes with Pro and Max of the person who receives); the rest is a proposal with the pull request

## Context

Many people who get promos through LinkTrack send music with it as well. Their promos are spread over a mailbox, and a link is found again only by searching for the email. The list "Sent to you" puts them in one place in the inbox, where they can be heard and answered.

So far a listening link had one credential, its token (ADR-0003), and only a hash of it is stored. The server cannot show somebody "their" links from what it has: it does not know the tokens. And every query so far stays inside one workspace (CLAUDE.md section 4), while promos come from many.

Two people can be hurt by a mistake here. An artist, when somebody hears an unreleased track that was not sent to them. And the person who receives, when an artist learns something they did not say, such as that they use LinkTrack.

## Decision

### 1. Whose a promo is

A promo belongs to an account when an email with its listening link **went out** to **the address the account signs in with now**, and that address is **confirmed**. Nothing else counts: not the address of the contact today, not an address that the person sends from, not a similar spelling apart from capital letters.

It does not count when the message is a draft, approved, waiting or failed, when the email came back, when it went out on another channel, when the link was never in the email, or when the artist deleted the contact.

This is asked in **one place**, `linksSentTo` in `src/server/repositories/sent-to-you.ts`. The list, the page, the sound, the artwork, the download, the answers, the beacon and the opt-out all go through it. The address is read from the account inside that query, so there is no moment in which an old one still counts, and nothing has to be undone when it changes. An index on the lower-case address of sent messages keeps it quick.

### 2. The way to the same link

In every address under `/l/`, `~<id of the link>` can stand in the place of the token. `openListenLink` and the opt-out resolve it, and everything behind them is the code that was there: the play limit, the end date, a link that was switched off, "feedback before the download", page versions, marks in downloads, the counting and the preview of an artist who looks at their own link.

- The id is no secret. It opens nothing without a session whose account the promo was sent to.
- **Everybody else gets the answer of a link that never was**, with the same status, headers and words: signed out, another account, a plan without the list, the setting off. There is no way to the sign-in page from there, because that would tell that the link exists.
- Who asks is settled before the link is looked for. So the queries are the same whether an id exists or not, and a visitor without a session causes none.
- No answer at such an address may be kept: pages, sound and pictures are `private, no-store`.

### 3. What each side learns

The artist sees what they see from the email: that it was opened, what was played and what was answered. A play from the list and the email's page are one link, so a limit counts both, and one press is one play. They are not told that the person has an account or used the list, on any screen or in any export.

The person sees nothing that the email did not give them. An account on Basic reads that the list comes with Pro, and not whether something waits: that would be a reason to buy made of somebody else's message.

### 4. The list

- Only links that open now. Newest email first, one row for each link, also after a follow-up. 20 on a page.
- An opt-out takes everything of that artist off the list and closes those pages in the app. The address in the email stays as it was: it opens the page, which says that they opted out.
- A single track with LinkTrack's own player plays in the list, with 1 to 5 under it. That answer changes the rating alone, never a comment that is there. A release, a SoundCloud player, a track that is out and a link whose plays are used up open their page instead, which has what they need.
- Everything the player needs comes with the list, because phones let only the press itself start a sound. Nothing is counted until somebody presses.
- An artist who sent a promo to their own address sees it as a preview, and nothing counts.

### 5. Who has it

`SENT_TO_YOU` is `off`, `testers` (the default) or `open`. With `testers`, only platform admins and the people an admin chose for it in Admin, Testers, have the list. An address there counts only once its account confirmed it, or anybody could sign up with the address of a tester. Who is taken off the list loses it with their next request.

With plans it is a benefit from Pro on (`sentToYou`), by the workspace of the person who receives. A plan belongs to a workspace, so an account that only listens does not have the list.

**Testers and admins need Pro or Max as well.** A tester on Basic reads that the list comes with Pro, like everybody later. So a test shows what people will really have, there is one rule about plans and not two, and nothing is taken away from a tester on the day the list opens. An admin can give a tester Pro in Admin, Users, and Admin, Testers, says so.

It works without the track pool. The inbox at `/pool/inbox` is then there with this part alone, and the artist app has the way to it in the spot where the way to the pool would be.

## Consequences

- There is one query that shows an account something of other workspaces by its email address. It gives out titles, artists and artwork of other workspaces to exactly the person they were sent to. Whoever changes it changes who hears unreleased music; its tests ask as an outsider first (`src/server/services/sent-to-you.int.test.ts`).
- A person who shares a mailbox with others can confirm it for one account only, which then has all the promos to it. The others have the links in the emails, as before.
- A promo to an address the person gave up stays readable in that mailbox and is not in the list.
- A closed link and a session that ran out look the same. Somebody who is signed out and opens such an address reads that the link is not available; the list itself asks them to sign in.

## Alternatives considered

- **A new token for each promo in the list.** It would work for anybody who gets hold of it, and it would be another secret to store, end and revoke.
- **Keeping the tokens encrypted.** It would turn a leaked database with its key into working links to every track.
- **Connecting an account with a contact once, and storing it.** The connection could outlive the address it was made with, and the artist's contact would hold that the person has an account.
- **An address of its own, such as `/pool/inbox/sent/<id>`.** Two pages would have to keep the same rules for limits, versions, downloads and answers, and one day they would not.
- **Matching the contact's address.** An artist can write any address into a contact. What counts is where an email went.
