# Leak finder: design

Date: 2026-12-18. Roadmap #13. Status: built. Approach A (audiowmark) chosen by the
maintainer, with "WAV no matter what". Built before plans and payments.

## Why

An unreleased track that turns up online can come from any of the people it
was sent to. Today LinkTrack knows who downloaded and when, but not which
copy leaked. The leak finder gives each person's download an inaudible mark,
and reads that mark back from a leaked file.

## Goals

1. Every download through a listening page is that person's own marked copy.
   WAV stays WAV, with the same sample rate and bit depth. MP3 stays MP3.
2. A "Find the leak" page: drop in a file, see whose copy it was.
3. The result is stated honestly, including "no mark found".
4. Recipients are told before they download.

## Non-goals

- Marking streams. A stream is served in ranges from one file, and marking
  each would cost a full copy per listener. Someone who records the stream
  leaves no mark, and the page says so.
- Proof. A mark says whose copy a file came from, not who uploaded it: links
  get forwarded and computers get shared.
- Searching the web for leaks.

## Approaches

| | Survives | Cost | Verdict |
|---|---|---|---|
| A. audiowmark | MP3 down to 96 kbit/s, AAC, 15 s clips, volume, resampling | One extra program in the image | **Chosen** |
| B. Own spread-spectrum code | Plain re-export | About 2 weeks, unproven | Rejected |
| C. Metadata tag | Nothing | 1 day | Rejected: removed by any re-export |

### Measured on 2026-12-18

audiowmark 0.6.5 built on Alpine 3.25, a 6:11 stereo 44.1 kHz WAV master,
default strength 10 (since lowered, see below), on the maintainer's Mac:

| Check | Result |
|---|---|
| Marking time and memory | about 3 s, under 10 MB |
| 16-bit/44.1, 24-bit/96, 32-bit float WAV | format kept, mark found |
| MP3 320, 192, 128, 96 and AAC 128 | found, 11 matches each |
| Volume -6 dB; resampled to 48 kHz | found, 11 matches |
| Clip of 15, 30 and 60 s from the MP3 128 | found, 1 to 2 matches |
| Pitched +4 % | found only with `--detect-speed` (15 s) |
| Wrong key | not found |
| Unmarked original | prints false patterns, sync score 0.20 (a real mark: 1.4) |
| Marked twice with one mark | identical files |
| Loudness of the mark | 28 dB below the track on average |

### Strength and loudness, measured on 2026-12-19

The maintainer's null test (flip one file's polarity, play both together)
left -38 dB RMS, -20 dB peak, on a master at -10 dB RMS that peaks at 0 dB.
Most of that was not the mark: audiowmark's limiter turned the whole track
down about 0.3 dB to make room for it. The app now passes `--test-no-limiter`,
so only the samples the mark pushes past full scale are clipped (by less than
the mark itself), and `--strength 6` instead of the default 10. A 60 s piece
of a 0 dB master, the same key and mark each time; found or lost is for the
copies made without the limiter:

| Strength | Null leftover, with limiter | Without limiter | WAV | MP3 128 | MP3 96 | AAC 128 | Shorter pieces of the MP3 128 |
|---|---|---|---|---|---|---|---|
| 10 | -38.4 dB | -46.9 dB | found | found | found | found | 30 s (also -3 dB), 15 s, 10 s |
| 6 | -41.5 dB | -51.3 dB | found | found | found | found | 30 s (also -3 dB), 15 s, 10 s |
| 5 | | -52.9 dB | found | found | found | found | 30 s (also -3 dB); not 15 s or 10 s |
| 4 | -43.6 dB | -54.8 dB | found | found | found | found | 30 s (also -3 dB); not 15 s or 10 s, nor a 30 s AAC clip at -3 dB |
| 3 | -44.9 dB | -57.3 dB | found | found | lost | lost | lost |

On the maintainer's 30 s clip at strength 6: found in WAV, MP3 128, MP3 96,
AAC 128, and 20 s pieces of the MP3 128 and AAC at -3 dB; 10 s pieces were
not found. At strength 5
its MP3 128 was lost, so 6 is the lowest with a margin. Its null leftover is
-51 dB RMS, -30 dB peak (was -38 dB, -20 dB). The limiter's 0.3 dB drop also
happened with a loud generated master (gain 0.982); without it the gain is
1.000, which `tests/marks` checks.

Above 30 s, a leaked full track gives several matches; 15 s or less is found
sometimes, not always.

### The server

The hosted server has 2 CPUs and 7.8 GB of memory (6.0 GB free, no swap).
Marking is about 3 s and under 10 MB for a 6-minute track, so the app makes
one marked copy at a time, and runs one leak check at a time; each is niced
below the web app. Others wait up to 60 s for a copy. Not tested: heavy
edits, mixing with another track, re-recording.

## Design

### Marks

- New table `download_mark`: `id`, `workspace_id`, `listen_link_id`,
  `track_id`, `mark` (16 random bytes, unique), `created_at`,
  `last_downloaded_at`. One row per listening link and track. It goes when
  the link goes, so deleting a contact also deletes the trace.
- The mark is random. It holds no name, id or email, so a leaked file tells
  a stranger nothing.
- New table `watermark_key`: one 128-bit audiowmark key per workspace,
  encrypted like other secrets (new purpose `watermark-key`), and covered by
  `keys:rotate`.

### Download

`streamDownloadFile` gets its bytes from `markedCopy(link, source)`:

1. Find or create the link's mark.
2. If a marked copy is cached, use it. Range requests and resumed downloads
   need the same bytes, so a copy is kept for 24 hours in
   `UPLOADS_DIR/.marked/`, then deleted. Cached copies do not count toward
   the artist's storage.
3. Otherwise run audiowmark (WAV in, WAV out), and for MP3 pipe through
   LAME at 320 kbit/s. One runs at a time, with a 60 s limit.
4. The existing ID3 and RIFF tagging runs on the marked copy.

Dropbox download links are fetched to a temporary file and marked the same
way. Archives and formats audiowmark cannot read are sent as they are, and
the campaign screen says "This file can't be marked".

**If marking fails, the download fails** with "try again in a minute". An
unmarked copy is never sent quietly.

If the server has no audiowmark (a developer's machine), downloads work as
today and nothing on any screen claims marks.

### Find the leak

`/leaks`, linked from the Tracks page. The artist drops a WAV, MP3, FLAC or
OGG file (same size limit as track uploads).

1. Store it in a temporary file, deleted when the check ends.
2. Run `audiowmark get` with the workspace's key. With no match, run again
   with `--detect-speed`.
3. A hit counts only when a decoded pattern equals a row in
   `download_mark` for **this workspace**. Scores alone never count, because
   unmarked files print random patterns too.

| Result | Text |
|---|---|
| One match | "This file came from **Lena Okafor**'s copy of *Track*, first downloaded on 12 Jan 2027 at 14:02." plus "The link may have been forwarded, so ask before you accuse." |
| Several matches | Lists each person |
| No match | "No mark found. The file may be a recording of the stream, heavily edited, from before marks existed, or from outside LinkTrack." |

One check at a time per workspace, 10 per hour.

### Telling people

- Listening page, beside the download button: "Your download carries an
  inaudible mark that is unique to you."
- Listening page privacy notice and the privacy policy: the same, with what
  is stored.
- Landing and features pages gain "Find the leak" in the same release, never
  before it works.

### Image and licence

- The `web` image builds audiowmark 0.6.5 and zita-resampler from pinned,
  checksummed sources and adds LAME and the needed libraries. FFmpeg is not
  needed for this design.
- audiowmark is GPLv3 or later. LinkTrack starts it as a separate program
  and does not link to it. `THIRD_PARTY.md` names it, its licence and its
  source. This is worth a check by whoever advises on the LinkTrack licence.

## Tests

- Unit: picking matches from audiowmark's output (real, random and empty).
- Integration: marks are unique and scoped to the workspace; a deleted link
  removes its mark; the key survives `keys:rotate`; marking failure sends no
  file; a resumed download gets identical bytes; cache clean-up.
- With the real program, in CI's Docker build: mark a generated WAV, encode
  to MP3 128, cut 30 s, read it back; 24-bit stays 24-bit.
- e2e: download as a recipient, drop the file on `/leaks`, see their name;
  another workspace sees "No mark found".

## Decisions taken here, open to correction

1. No mark, no download (above).
2. Available on every plan until prices are set.
3. On for every campaign with downloads, with no off switch.
