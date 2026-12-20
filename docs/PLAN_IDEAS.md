# Ideas for paid plans

Written 2026-12-20 for the maintainer to choose from. Nothing here is decided.
Only the first idea exists and works today; **Admin → Plans** sets it.

Three rules for every idea (CLAUDE.md §2):

- Paying never means sending more or faster, and never buys a way to reach someone.
- Contact data is never sold, and one artist's contacts never go to another.
- Nothing an artist has today moves behind a paid plan. Plans add; they do not take away.

"Cost to run" is for one small server, per paying artist. Size: S is about a
day of building, M a few days, L a week or more.

## The list, best first

| # | Benefit | Who wants it | What exists already | Cost to run | Size | Suggested plan |
|---|---|---|---|---|---|---|
| 1 | **More upload storage** | Artists who send WAV files | Works today: 1, 10 and 50 GB | Up to about $1 a month for 10 GB and $5 for 50 GB, if full | Built | Pro and Max |
| 2 | **Your colours and logo on the listening page** | Artists with a visual style; every label | Works since 2026-12-20: Settings, Look | Almost nothing | Built | Pro and Max |
| 3 | **Press kit page** (bio, photos, links) | Artists who pitch to press, radio and bookers | Profile, links and picture; no press kit page | Almost nothing: photos count towards storage | M | A simple one on Basic, more photos on Pro |
| 4 | **Team seats** | Labels and managers who work together | The database already knows members and roles; no way to invite anyone | Almost nothing | L | Max |
| 5 | **Several artist names in one account** | Producers with two projects; small labels | One profile per account | Almost nothing | L | Max |
| 6 | **Branded reports** (your logo, saved as PDF) | Labels that report to their artists | The shared report page, which prints cleanly | Almost nothing | S, after 2 | Pro |
| 7 | **Compare campaigns over time** | Artists with ten or more promos | All the numbers, one campaign at a time | Almost nothing | M | Pro |
| 8 | **Release day helper**: swap private for public links and draft "it's out" notes, each one approved by the artist | Anyone who promoed the track first | Public links, message templates, the review step | Almost nothing; the normal sending limits apply | M | Pro |
| 9 | **Your own web address for listening pages**, such as promo.yourlabel.com | Labels | Automatic HTTPS on the server | Almost nothing, but people will need help setting it up | L | Max |
| 10 | **Help from a person**: a setup call and answers first | Artists who find email setup hard | Guided setup and the guide | Your own time, the dearest cost here; about 30 minutes each | S | Max, limited places |
| 11 | **Check many files at once in Find the leak** | Labels that find several leaked files | Checking one file at a time | Heavy on the processor: files must wait in line | S | Max |
| 12 | **Move old uploads to cheaper storage** ("archiving") | You, not the artist: nobody pays for it | Uploads on the server's disk, and a small streaming copy of each WAV | See below: saves nothing today | L | Not a plan benefit |
| 13 | **LinkTrack sends for you** (no app password): mail goes out through a sending service from an address on linktrack.app or the artist's own domain, and replies go to the artist's own inbox | Artists who find email setup hard, or have no Gmail | Email sending, pacing, caps and the opt-out line | A sending service: well under $1 per 1,000 emails; the real cost is guarding a shared reputation | L, after linktrack.app has SPF, DKIM and DMARC | Declined |

**Declined by the maintainer on 2026-12-20:** no paid sending. Artists are shown instead how to raise their own daily limit.

Idea 13 never sends as the artist's own Gmail or Hotmail address: mail claiming to be from
@gmail.com that does not come from Google's servers fails its checks and lands in spam or is
refused. It sells convenience, never volume. One careless artist hurts every artist on the
shared address, so it needs strict caps, quick suspension and bounce and complaint handling first.

My pick for a first paid offer: **1, 2 and 6 for Pro; 1 and 4 for Max.**

Custom colours and press kits were left out of the roadmap on 2026-12-16 as
part of section F. The maintainer chose 2 on 2026-12-20; 3 is still left out.

## Archiving: does it save money?

**Not now.** Prices read from Google's own pages on 2026-12-20, for a US region:

| Where | Per GB a month | Note |
|---|---|---|
| Server disk, balanced | $0.10 | You pay for its full size, used or not |
| Server disk, standard | $0.04 | Slower |
| Cloud Storage, Standard | $0.02 | First 5 GB free in some US regions |
| Cloud Storage, Nearline | $0.01 | Plus $0.01 per GB each time it is read; 30 days minimum |

- **The whole 20 GB disk costs about $2 a month** ($0.80 on a standard disk).
  That is the most there is to save.
- Google can make a disk larger but not smaller. Moving files off it saves **$0**
  until it would otherwise have to grow.
- After that, each 10 GB kept off the disk saves about **$0.80 a month**. With
  100 GB of old uploads it is about $8 a month.
- It is a week or more of work, and adds a second place that backups, deleting
  and the leak finder must get right.

**What to do instead:** when the health screen says the disk is 80% full, make
it larger. 10 GB more costs about $1 a month and takes a few minutes.

**When to look again:** around 100 GB of uploads, or when someone fills a 50 GB
plan. The cheapest good version then is to keep the small streaming copy on the
server, so pages still play at once, and move only the original WAV of tracks
nobody opened for 90 days. A download of an old track would start a little later.

One thing to know now: Max promises 50 GB and the disk has 20 GB. That is fine
while nobody is near it, but make the disk larger before selling Max.

## Prices (a suggestion, not a decision)

| Plan | Suggested range | Why |
|---|---|---|
| Basic | Free | It costs about $0.35 a month and brings artists in |
| Pro | $6 to $9 a month | Costs you about $3 with its 10 GB full and normal listening |
| Max | $15 to $25 a month | Costs you up to about $10 if its 50 GB are full and busy |
| A year | The price of 10 months | Fewer card fees, and artists plan by the year |

The costs are the worst case from the
[plans design](superpowers/specs/2026-12-18-admin-and-plans-design.md) (§6.1a).
That design named $7 and $19, which are inside these ranges. No price is set in
the app. Ask three to five artists what they pay for now before you choose.

Sources: [Google disk prices](https://cloud.google.com/compute/disks-image-pricing),
[Google Cloud Storage prices](https://cloud.google.com/storage/pricing).
