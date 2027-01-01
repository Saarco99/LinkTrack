# Marked downloads and the leak finder

How LinkTrack hides a personal mark in every download, and how a leaked file is traced back to the copy it came from. This page is for contributors. Every statement points to the code that does it.

## What it does

When a recipient downloads an unreleased track, LinkTrack gives them **their own copy** with an inaudible mark in it. If the track later turns up online, the artist drops the leaked file on **Find the leak** (`/leaks`) and LinkTrack says whose copy it was and when it was first downloaded.

Limits, also shown on the `/leaks` page:

- **It names the copy, not the person who leaked it.** A copy can be forwarded, stolen or shared by someone else.
- **Downloads only.** The stream on the listening page carries no mark, so a recording of the stream cannot be traced.
- **It usually survives** re-encoding to MP3 and cutting the track. A whole leaked track is found reliably, half a track usually, a short clip rarely. Measurements are in [PROJECT_CONTEXT.md §3.4a](PROJECT_CONTEXT.md).

The feature is on only when the server has both marking programs (see [Programs](#programs-and-the-docker-image)). Without them, downloads go out as before and no screen mentions marks (`marksAreOn` in `src/server/services/marked-downloads.ts`).

## The whole process

From an uploaded track to a named copy. The two halves are shown in detail in [Marking flow](#marking-flow) and [Finding flow](#finding-flow).

```mermaid
flowchart TD
    A["Artist uploads a track, or adds a Dropbox link"] --> B["Campaign with downloads on"]
    B --> C["Each recipient gets a private listening link"]
    C --> D["Recipient presses Download"]
    D --> E["LinkTrack gives this person their own mark for this track"]
    E --> F["First copy of this file: listen once, store a mark plan"]
    F --> G["Mark a few short windows, check it survives a poor MP3"]
    G --> H{"Readable?"}
    H -- "yes" --> I["Copy with short marks"]
    H -- "no" --> J["Copy with a whole-track mark"]
    I --> K["Recipient gets their copy; first download time saved"]
    J --> K
    K --> L["Weeks later: the track turns up online"]
    L --> M["Artist drops the leaked file on Find the leak"]
    M --> N["Check in the worker: whole mark, short marks, speed search"]
    N --> O{"A pattern equals a stored mark of this workspace?"}
    O -- "yes" --> P["Result: whose copy, which track, first downloaded when"]
    O -- "no" --> Q["Result: no mark of this workspace found"]
    P --> R["Leaked file deleted, result kept in the job queue for 1 hour"]
    Q --> R
```

## Two kinds of mark

Each person gets one row in `download_mark` per track, made on first download, so every download by that person carries the same mark (`ensureDownloadMark` in `src/server/repositories/download-marks.ts`).

| Mark        | Size                     | Where in the audio                        | Used for                                            |
| ----------- | ------------------------ | ----------------------------------------- | --------------------------------------------------- |
| Short mark  | 20 bits, 5 hex digits    | A few windows of about 2 s each           | New copies (since 2026-12-20)                       |
| Whole mark  | 128 bits, 32 hex digits  | From start to end                         | Fallback, and copies made before short marks        |

- The short mark is unique **within a workspace** (about a million values; `00000` is never given out, because an empty window could read as it). If a random draw is taken, it draws again, up to 20 times.
- The whole mark is random and unique on the whole server.
- Outside the windows, a WAV download is the master to the last bit, also when the master is a FLAC or AIFF. MP3 downloads are encoded again as a whole, so they differ everywhere.

## Marking flow

What happens when a recipient presses Download on a listening page (`/l/[token]/download`) or a catalog page (`/c/[token]/download`). The track pool goes the same way with other checks: see [Downloads from the track pool](#downloads-from-the-track-pool).

```mermaid
flowchart TD
    A["Recipient presses Download"] --> B{"Link open, downloads on, track not released, feedback given if asked?"}
    B -- "no" --> X["Same 'unavailable' answer for every reason"]
    B -- "yes" --> C["loadDownloadSource: Dropbox link wins over the upload"]
    C --> D{"Marking programs on this server and a format that can be marked?"}
    D -- "no" --> U["Unmarked: the file goes out as it is"]
    D -- "yes" --> E["ensureDownloadMark: one mark per person per track"]
    E --> F{"Copy for this mark and file already kept?"}
    F -- "yes" --> K["Use the kept copy"]
    F -- "no" --> G["Wait for the one marking slot"]
    G --> H["Fetch from Dropbox, or read the upload"]
    H --> I["Mark plan: stored, or made now by listening once"]
    I --> J{"Short mark in the fewest windows still readable after a 96 kbit/s MP3?"}
    J -- "yes" --> L["Write the copy with marked windows"]
    J -- "no" --> M["Whole-track mark from start to end"]
    L --> N["WAV, or MP3 at 320 kbit/s through LAME"]
    M --> N
    N --> K
    K --> O["Count the download if a real session; recordMarkedDownload"]
    O --> P["Redirect to a signed, short-lived file address"]
    I -.->|"marking error"| M
    J -.->|"marking error"| M
    H -.->|"any error"| Q["Failed: nothing sent, retry page or 503"]
    I -.->|"timeout or other error"| Q
    M -.->|"any error"| Q
    N -.->|"any error"| Q
```

### Step by step

1. **Checks.** `startDownload` in `src/server/services/listening.ts` (or `startCatalogDownload` in `catalog-page.ts`) opens the link and checks downloads are allowed, the track is not out yet, and feedback is in when the campaign asks for it first. Every refusal gives the same answer, so a token cannot be probed.
2. **Source.** `loadDownloadSource` picks a Dropbox link the artist added on purpose over the uploaded file. Its `markedFormat` comes from `markedFormatFor` (see [Formats](#formats-that-can-be-marked)).
3. **Mark.** `prepareDownload` in `src/server/services/marked-downloads.ts` calls `ensureDownloadMark`. The owner is the listening link, the catalog link or, in the track pool, the listener.
4. **Kept copy or new copy.** The copy's name is the mark id plus a hash of the source, so the same person and file always map to one copy. Requests for the same copy that arrive together share one run.
5. **Mark plan.** `planFor` looks up `mark_plan` by track and audio (the upload's storage key, or the SHA-256 of a Dropbox file, since a link can point to a new file at any time). If none exists, `planMarks` in `src/server/audio/short-marks.ts` listens to the master once and picks window sets of 4, 6, 8 and 12 windows in quiet parts with enough midrange (`src/server/domain/leaks/windows.ts`). The first plan stored for a file stays, so every copy has its marks in the same places.
6. **Short mark.** `addShortMark` cuts the windows out, joins them into one clip, marks it with `audiowmark --short 20`, fades the result back in, and checks it can still be read after a 96 kbit/s MP3. It uses the smallest set that passes.
7. **Fallback.** When no set passes, or making the plan or the short mark fails with a marking error, `markInto` writes the 128-bit mark through the whole track. A timeout, a stopped program or a database error is not a marking error: the download fails instead, so nothing goes out unmarked.
8. **Output.** WAV, FLAC and AIFF leave as WAV with the same rate and depth. Everything else becomes MP3 at 320 kbit/s through LAME (`src/server/audio/marking-tool.ts`).
9. **Count.** Only after the copy is ready, and only for a session a page beacon created, not a bot and not the artist, is the download counted and `recordMarkedDownload` sets `firstDownloadedAt` / `lastDownloadedAt`. The artist previewing a recipient's page gets that person's copy without a first download being recorded.
10. **Hand-off.** The route redirects to `/download/file` with a signed grant. That route calls `prepareDownload` again, which finds the kept copy, so a resumed download gets the same bytes. An ID3 tag is added on the way out (`taggedDownloadResponse` in `src/server/services/track-audio.ts`).

### Downloads from the track pool

`POST /pool/tracks/[entryId]/download` makes the copy and answers with the signed address; `GET` sends the file (`src/server/services/pool-downloads.ts`, ADR-0008 section 6). What differs from a private link:

- **Who may.** A signed-in listener, for a track that is in the pool now, when its artist lets everybody download or said yes to this listener, and nobody blocked the other. The first day, the promise and 20 downloads a day hold as well.
- **Source.** The upload or its MP3 copy, as the artist chose (`loadUploadSource`), never a Dropbox link.
- **Count.** One row in `pool_download`, written under a lock once the copy is ready, with everything checked again. A resumed download adds none.
- **Mark.** The listener's own for that track, apart from the mark of a private link to the same person. The leak finder gives the public name and says that the copy came from the pool.
- **A listener who leaves** takes the name and the times off the mark (`forgetListenerMarks`). The mark stays, and the leak finder says that the copy went to a listener who has left.

### The "marked or not sent" rule

A file that can be marked is **marked, or not sent**. `prepareDownload` is the only place that decides this. It returns one of:

| Result     | When                                                                  | What the recipient gets                                     |
| ---------- | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| `marked`   | The copy was made or found                                            | Their own copy                                              |
| `unmarked` | No marking programs, or a format that cannot be marked (e.g. a ZIP)   | The file as it is                                           |
| `failed`   | Any error: Dropbox did not serve the file, disk full, program failed  | A "try again" page, or `503` with `Retry-After` for a resume |

A program that is installed but broken makes downloads **fail**, never go out unmarked: `findMarkingPrograms` only checks the programs are present (`src/server/audio/marking-tool.ts`). A failed download is not counted (`notPreparedResponse` in `src/server/services/listening-media.ts`).

Before sending, the campaign screen warns the artist when people can download a file that cannot be marked (`campaignDownloadIsUnmarkable`). The listening page says a download is marked only when it will be, and names the format people get (`describeDownload`). The track page tells the artist that a FLAC or AIFF is downloaded as a WAV.

## Finding flow

What happens when the artist drops a leaked file on `/leaks`.

```mermaid
flowchart TD
    A["Artist drops a file on /leaks"] --> B["PUT /api/leaks: same origin, signed-in member"]
    B --> C{"Marks on, file not said to be over 300 MB?"}
    C -- "no" --> R["Refused with a reason"]
    C -- "yes" --> Q["Queue a leaks.check job held 90 s ahead: one open per workspace"]
    Q -- "the workspace has one open" --> R
    Q --> L{"Under 10 this hour, disk room?"}
    L -- "no" --> R
    L -- "yes" --> D["Save to UPLOADS_DIR/.marked/leaks, named after the check, holding the job; first bytes must be WAV, MP3, FLAC, AIFF or OGG"]
    D -- "not audio or too large: counts toward the hour" --> R
    D --> RE["Release the job to the worker"]
    RE --> E["Answer 202; the page asks about this check every 2 s"]
    RE --> F["The worker takes the job, one check at a time"]
    F --> W{"Waited over 20 min since release?"}
    W -- "yes" --> BU["Busy, no search"]
    W -- "no" --> G{"Workspace has a marking key?"}
    G -- "no" --> N["No match"]
    G -- "yes" --> S1["1: whole-track mark, normal speed"]
    S1 -- "no match" --> S2["2: short marks, at each place a stored mark plan fits"]
    S2 -- "no match" --> S3["3: whole-track mark with speed detection"]
    S3 -- "no match" --> N
    S1 -- "match" --> M["Compare with stored marks of this workspace"]
    S2 -- "match" --> M
    S3 -- "match" --> M
    M --> H["Answer stored as the job's output, deleted after 1 hour"]
    N --> H
    BU --> H
    H --> Z["Uploaded file deleted, whatever happened"]
```

### Step by step

1. **Upload.** `src/app/(app)/leaks/leak-finder.tsx` sends the file with `PUT /api/leaks`. The route (`src/app/api/leaks/route.ts`) accepts only requests whose `Origin` is the app's own, from a signed-in member.
2. **Hold the place.** `startLeakCheck` in `src/server/services/leak-checks.ts` refuses when marks are off or the request says the file is over 300 MB. Then, before any byte of the file is stored, it sends a `leaks.check` pg-boss job (`src/server/jobs/leak-checks.ts`) that starts 90 s ahead (`HOLD_SECONDS`). The queue's `exclusive` policy, keyed by workspace, keeps one check waiting or running per workspace, so of two uploads at once, in one web process or two, the second is refused as "running" straight away and never takes disk room or time. With the place held, the check is refused when the workspace has begun more than 10 in the last hour (the job is then deleted, so it does not count) or the disk has no room. The limits are read from the job queue, not from a process's memory, so they hold for every web process and survive a restart. A queue the worker has not made yet, as during a deploy, answers "not available" before the upload.
3. **Upload and release.** The file is saved as `UPLOADS_DIR/.marked/leaks/<check id>` (`src/server/storage/leak-files.ts`), in the uploads volume that the web app and the worker share. While it arrives, the web process moves the job's start on every 30 s, so a slow upload keeps the place. The file must start like WAV, MP3, FLAC, AIFF or OGG (`sniffLeakFormat`). A file refused here (not audio, too large, empty) ends its job as refused: that is no answer to show, but it counts toward the 10, as before the check moved to the worker. A whole file releases the job, once any push-back on its way has landed: it is marked `uploaded` and starts now. If the place lapsed meanwhile and the worker deleted the file, the upload ends as interrupted instead. The job holds the workspace, the file's name and that mark, nothing else. The route answers `202` and the page asks `GET /api/leaks?check=<id>` every 2 seconds. After 3 answers in a row it cannot use (offline, signed out, marks turned off, a broken server) it stops asking and says to reload the page.
4. **Worker.** The worker takes one check at a time (`registerLeakCheckJobs` in `src/server/jobs/index.ts`), so a check's minute of CPU is never spent in the process that serves pages. A check that waited more than 20 minutes ends as "busy" without a search, since the page already said so.
5. **Three searches**, quickest first, stopping at the first that names someone (`search`):
   1. The whole-track mark at normal speed. Finds copies from before short marks in seconds.
   2. Short marks. `findShortMarks` lines up the leaked file's loudness outline with every stored mark plan of the workspace (`src/server/domain/leaks/alignment.ts`), tries the best 4 places, cuts the windows at each, and reads them. A changed speed is undone by reading at the original rate.
   3. The whole-track mark with `--detect-speed`, about three times slower than the first.
6. **Match.** audiowmark prints random patterns even for a clean file, so a pattern counts only when it equals a stored mark. Scores are ignored on purpose (`marksFrom` in `src/server/domain/leaks/marking.ts`). Short marks count only on the track whose plan found them (`findShortMarkMatches`).
7. **Result.** Track, version, the contact's name (or the name saved when the campaign was sent), whether it came from a catalog, and when it was first downloaded. The worker returns it, and pg-boss keeps it as the job's output. Every way a check ends is an answer, so the queue never stores an error.
8. **Clean-up.** The worker deletes the uploaded file when the check ends, whether it found something, found nothing or failed.

### When a check is lost

A restart or deploy of the web app loses nothing: the check is in the queue, and any web process answers for it. The worker can still stop halfway (a deploy, a crash). `checkOfJob` in `src/server/domain/leaks/checks.ts` turns what the queue holds into what the page shows, so the page never waits forever:

| The queue holds                                                    | The page shows                                     |
| ------------------------------------------------------------------ | -------------------------------------------------- |
| A job whose file is arriving and whose start is still ahead         | Looking for a mark                                 |
| A job whose file is arriving and whose start passed over 30 s ago (the web process stopped; the 30 s allow for a web clock ahead of the database's) | Interrupted: drop the file in again |
| A released job waiting for less than 20 minutes, or running with a heartbeat in the last 90 s | Looking for a mark        |
| A released job waiting for more than 20 minutes                     | Busy: other checks are still running               |
| A running job silent for 90 s                                       | Interrupted                                        |
| A job running for over 40 minutes, or one pg-boss failed when its time ran out | Took too long: try a shorter part      |
| A job pg-boss failed otherwise (heartbeat lost) or cancelled        | Interrupted                                        |
| No job with that id in this workspace                               | Interrupted                                        |

pg-boss's own monitor fails a job whose worker stopped sending heartbeats (every 15 s, `heartbeatSeconds: 30`), and no check is tried twice (`retryLimit: 0`). A job that can never end by itself does not keep the workspace's one place: the next start settles it with the answer its page was shown and deletes its file. A worker that takes a job whose file never finished arriving ends it as interrupted and deletes the part that came.

```mermaid
sequenceDiagram
    participant Page as Leaks page
    participant API as /api/leaks (web)
    participant Queue as pg-boss (Postgres)
    participant Worker as Worker
    participant Tool as audiowmark
    participant DB as Postgres
    Page->>API: PUT the file
    API->>Queue: send leaks.check (id, one per workspace, starts in 90 s)
    Queue-->>API: the place, or none: refused as running
    API->>Queue: count this hour's checks
    loop every 30 s while the file arrives
        API->>Queue: move the start on
    end
    API->>API: save to .marked/leaks/<id>
    API->>Queue: release: uploaded, start now
    API-->>Page: 202, checking
    par search
        Queue->>Worker: the job
        Worker->>DB: read the marking key
        Worker->>Tool: whole mark, short marks, then speed search
        Tool-->>Worker: patterns
        Worker->>DB: find stored marks in this workspace
        Worker->>Queue: answer as the job's output
        Worker->>Worker: delete the file
    and poll
        loop every 2 s
            Page->>API: GET ?check=<id>
            API->>Queue: find the job of this workspace
            API-->>Page: checking, done, failed or interrupted
        end
    end
```

## LinkTrack's layer around audiowmark

audiowmark only hides and reads a pattern in a sound file. Everything that makes the mark small, reliable and traceable is LinkTrack's own code.

### Short marks in a few windows

`src/server/audio/short-marks.ts`. A 128-bit mark needs most of a minute of sound, so it runs through the whole track. A 20-bit short mark (`audiowmark --short 20`) fits in seconds. LinkTrack cuts a few windows out of the master, joins them into one clip, marks the clip, and writes each marked window back in place with a 10 ms fade at both ends, so there is no click (`fadedInto` in `src/server/audio/wav.ts`). Every other sample is copied unchanged. A window is about 2 s: exactly 86 audiowmark frames of 1024 samples at 44.1 kHz, so no frame reaches from one window into the next (`WINDOW_SECONDS` in `src/server/domain/leaks/windows.ts`).

### How windows are picked by loudness

`src/server/audio/levels.ts` listens through the master once and measures, for each 50 ms slice, the overall loudness and the loudness between about 860 and 4,300 Hz, the band audiowmark hides its mark in (a steep band filter). `chooseWindows` in `src/server/domain/leaks/windows.ts` then, with no randomness, so one file always gives the same windows:

- splits the track into as many equal parts as there are windows, and takes the **quietest** usable window in each part, since the mark stays the same distance below the music and quiet passages change least;
- skips windows where more than 5% of the time the midrange is below -60 dB (silence or a bare sub-bass cannot carry the mark);
- keeps 1 s clear of each end (encoders add or cut sound there) and 1 s between windows.

It makes sets of 4, 6, 8 and 12 windows. Dense, loud masters need more windows to be read back.

### Mark plans, stored and reused

The windows, the track length and a loudness outline (one byte per 50 ms, up to 10 minutes) are a **mark plan**, stored in `mark_plan` per workspace, track and audio file (`getMarkPlan` and `keepMarkPlan` in `src/server/repositories/download-marks.ts`). The audio file is the upload's storage key, or the SHA-256 of a Dropbox file. The first plan stored for a file wins, so every copy of that file has its marks in the same places. The leak finder needs this: it reads every plan of the workspace (`listMarkPlans`, newest first) to know where to cut.

### Read-back check and fallback

Before a copy goes out, `addShortMark` checks the marked windows: it encodes them, with the fades, as a 96 kbit/s MP3 and reads the mark back. A 112 kbit/s check once passed a copy that was lost in an MP3 128 of the whole track, so 96 leaves a margin (`CHECK_KBITS`). It tries the sets from smallest to largest and uses the first one that reads back. If none does (silence, or a track too short for 4 windows, about 13 seconds), or audiowmark exits with an error on the short mark, `markInto` in `src/server/services/marked-downloads.ts` writes the 128-bit mark through the whole track. A file that can be marked is never sent without a mark.

### Mark strength 6, not 10

audiowmark's default strength is 10. LinkTrack uses 6 (`MARK_STRENGTH` in `src/server/audio/marking-tool.ts`). Measured on 2026-12-19: at 6 a null test of a -10 dB master leaves -51 dB, and the mark is still found after MP3 128 and 96, AAC 128, and in 30 s clips of MP3 128 and AAC 128 turned down 3 dB. At 5 it was lost in an MP3 128 of a 30 s clip. The cost is that clips under 15 s are found less often than at 10. LinkTrack also turns off audiowmark's limiter (`--test-no-limiter`), which would lower a master that peaks at 0 dB by about 0.3 dB all the way through, louder than the mark itself.

### Search order

The three searches in `src/server/services/leak-checks.ts` run quickest first and stop at the first match: the whole-track mark (seconds), then short marks at each place where a stored plan fits the leaked file (seconds to about a minute), then the whole-track mark with speed detection (about three times the first). For short marks, `findShortMarks` lines up the leaked file's loudness outline with each plan's outline (`src/server/domain/leaks/alignment.ts`), so a copy that was trimmed, re-encoded or slightly sped up is cut at the right places. Details are in [Finding flow](#finding-flow).

## Moving parts

### Workspace marking key

Each workspace has one random 128-bit key in `watermark_key`, made the first time a copy is marked (`ensureWatermarkKey`). It is encrypted at rest with `ENCRYPTION_KEY` (AES-256-GCM, like other secrets) and re-encrypted by `pnpm keys:rotate` (`src/server/services/key-rotation.ts`). A workspace without a key has never marked a file, so the leak finder answers "no match" without searching.

The key reaches audiowmark in a private file (mode `0600`, in a temporary folder that only the app's user can open), never as a command argument, because arguments are visible to every user of the machine.

### Tables

Defined in `src/server/db/schema/listening.ts`.

| Table           | What it holds                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `download_mark` | One row per person and track: owner (listening link, catalog link **or** listener of the track pool), `mark`, `shortMark`, first and last download time. Deleted with its link; one from the pool (`from_pool`) loses its owner and times when the listener leaves, and goes with the track. |
| `mark_plan`     | Where one master file carries its short marks: track, audio id, length, window sets and a loudness outline (one byte per 50 ms). Deleted with its track. |
| `watermark_key` | The workspace's marking key, encrypted.                                                                          |

### Programs and the Docker image

- **audiowmark** writes and reads the marks. It reads WAV, FLAC, AIFF, OGG, Opus and MP3, and always writes WAV. It also serves as the decoder (at strength 0 it changes nothing).
- **LAME** writes the MP3 copies.
- **flac** packs WAV and AIFF uploads a day after they arrive (worker) and unpacks them for a download (web). The unpacked file is kept like a marked copy, so everyone who downloads the track shares it (`unpackedUpload` in `src/server/services/marked-downloads.ts`, `src/server/services/pack-uploads.ts`).

They are started as separate processes, with no shell, a minimal environment (none of the app's secrets) and lower priority than the web app (`src/server/audio/programs.ts`). Mark strength is 6, below audiowmark's default of 10, measured as the quietest that still survives MP3 128 (`MARK_STRENGTH`).

The `Dockerfile` builds audiowmark from source (checksummed) in the `audiowmark` stage and copies it (with libzita-resampler) into the `marking` stage, which installs LAME and flac with `apk add`. Both images are built on `marking`: the **web** image marks downloads, and the **worker** image looks for marks in leaked files and makes the streaming copies with LAME. Licences are in `THIRD_PARTY.md`.

### Pacing

| Work        | At once      | Wait limit | Other limits                                        |
| ----------- | ------------ | ---------- | --------------------------------------------------- |
| Marked copy | 1 per server | 60 s; 5 min in the track pool | Dropbox fetch: 120 s, 1 GB          |
| Leak check  | 1 per worker | 20 min     | 1 waiting or running and 10 per hour per workspace, 300 MB file, 40 min per check |

A leak check that waits too long ends as "busy". Program timeouts are 60 s for marking and 10 min for searching. The leak check limits are read from the job queue, not from a process's memory, so they hold across web processes and restarts, and the workspace's place is taken before its file arrives.

### How long a copy takes, and the bar

Measured on 2027-01-01 with a made-up track of 7 minutes, in the web image with 2 cores, twice each way, on a computer that was busy with other work:

| Step                                        | MP3 from an MP3 | WAV from a WAV |
| ------------------------------------------- | --------------- | -------------- |
| Find the quiet places (the first copy only) | 4 to 6 s        | 2 to 4 s       |
| Cut the windows out                         | 4 to 5 s        | under 1 s      |
| Mark them                                   | 0.1 s           | 0.1 s          |
| Read the mark back                          | 3 to 5 s        | 3 to 5 s       |
| Write the file                              | 16 to 20 s      | under 1 s      |
| All but the first step, until now           | 25 to 31 s      | 4 to 6 s       |
| All but the first step, since this change   | 19 to 24 s      | 4 s            |

An MP3 is now written while the mark is read back, and stopped when the mark is too weak. The files are the same, byte for byte. Nearly all the rest is LAME writing the whole track again.

In the track pool the page shows a bar (`src/server/services/copy-line.ts`, asked through `GET /pool/tracks/{id}/download/progress`). It moves only with the sound that passed through the programs, never with a clock. How long it will take comes from the times above, corrected with what the copies since the server started really took, and includes the copies that are made before it.

### Clean-up of old copies

Copies live in `<UPLOADS_DIR>/.marked`, on the same disk as uploads (`src/server/storage/marked-copies.ts`). They can always be made again; they are kept so a resumed download gets the same bytes.

- A copy nobody asked for in 24 hours is deleted. Each request for it resets the clock.
- Work files older than one hour, and key folders a crash left behind, are deleted.
- All copies together stay under 2 GB, and 500 MB of the disk is kept free. To make room, the oldest copies not used in the last 10 minutes go first.

`startMarkedCopyCleanUp` runs at start-up and then every hour, from `src/instrumentation-node.ts`.

Leak checks have their own sweep, the `leaks.sweep` job in the worker, at its start and then every minute (`purgeLeakChecks` and `removeLeftoverLeakFiles` in `src/server/services/leak-checks.ts`):

- A check's job, with its result, is deleted an hour after the check ended. The page stops showing it at that hour too. pg-boss's own `deleteAfterSeconds` is only a backstop, since its maintenance runs once a day.
- A file in `.marked/leaks` is deleted when its check has ended, or when it has no check and has not been written to for an hour (an upload may take that long). A file whose check waits or runs stays.

### Formats that can be marked

Decided by `markedFormatOf` from what an uploaded file holds, and from the file name of a Dropbox link by `markedFormatFor` (`src/server/domain/leaks/marking.ts`), so the warning on the campaign screen and the download always agree.

| File       | Leaves as |
| ---------- | --------- |
| WAV, FLAC, AIF, AIFF | WAV |
| MP3, OGG, Opus      | MP3 |
| Anything else, e.g. ZIP stems | Not marked, sent as it is |

Uploads are WAV, MP3, FLAC or AIFF. OGG, Opus and archives only come from Dropbox links.

A FLAC or AIFF upload is unpacked by audiowmark when a copy is made; the master itself is never changed. Before the copy, LinkTrack makes room for the sound as it is unpacked, which a FLAC's first block gives (`copyRoom` in `src/server/services/marked-downloads.ts`). On a server without the marking programs, both are downloaded exactly as they were uploaded, without the tags a WAV or MP3 gets.

## Privacy and security

- **No audio URLs, tokens or marks in logs.** `MarkingError` and `ProgramError` carry only a reason (`timeout`, `stopped`, `failed`), never paths, keys or marks. The logger also redacts tokens and query strings (`src/lib/logger.ts`).
- **Leak results name people, so they are kept for one hour only.** They are the output of the check's job in pg-boss's table, which the worker's sweep deletes an hour after the check ended (pg-boss keeps no archive). The job's data holds only the workspace and the file's name. LinkTrack never stores an error in a job: a check that fails ends with a reason such as `unreadable`, and pg-boss's own note on a job it failed says only why (a lost heartbeat, a timeout). The uploaded file is always deleted, by the worker after the check, or by the sweep when a worker or web process stopped halfway.
- **One workspace only.** Every lookup is scoped by `workspaceId`, and each workspace has its own key, so another workspace can neither read its marks nor match them. An integration test checks that another workspace learns nothing.
- **Recipients are told.** The listening page says the download is marked, beside the button and in its privacy notice, only when it really is. The track pool says it before the press.

## How to test

| Command                                 | What it checks                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------ |
| `pnpm test`                             | Pure rules: formats, short marks, windows, alignment, WAV handling, clean-up   |
| `pnpm test:integration`                 | The flows against Postgres with a fake marking tool (`tests/support/fake-marking.ts`): `marked-downloads.int.test.ts`, `leak-checks.int.test.ts` (with a real pg-boss queue, two web clients and a worker: limits across processes, restarts, interrupted checks, clean-up), `listening-media.int.test.ts` |
| `pnpm test:e2e`                         | `leak-finder.spec.ts`, with stand-in programs and a worker that runs only the leak jobs (`tests/e2e/support/leak-worker.ts`, started by global setup) |
| `docker build --target marks-check .`   | Marks, converts, cuts and reads back real files with the real audiowmark and LAME, in the image that ships them (`tests/marks/`). CI runs it on every PR |
| `pnpm test:marks`                       | The same on your machine; fails when the programs are not on the `PATH`        |

## Code map

| File                                                   | Responsibility                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------------- |
| `src/server/domain/leaks/marking.ts`                   | Which formats can be marked, file names, short-mark values, reading audiowmark's answer, leak file types |
| `src/server/domain/leaks/windows.ts`                   | Where the short-mark windows go                                        |
| `src/server/domain/leaks/alignment.ts`                 | Lining up a leaked file with a master by loudness                      |
| `src/server/services/marked-downloads.ts`              | `prepareDownload`: the marked-or-not-sent decision, copy making, pacing |
| `src/server/services/leak-checks.ts`                   | Leak check start and limits (web), the three searches and the clean-up (worker) |
| `src/server/domain/leaks/checks.ts`                    | What the page is told for a job in the queue; limits and times         |
| `src/server/jobs/leak-checks.ts`                       | The `leaks.check` and `leaks.sweep` queues, job data, the job runner   |
| `src/server/jobs/client.ts`                            | The web app's client of the job queue                                  |
| `src/server/storage/leak-files.ts`                     | Files dropped on Find the leak, named after their check                |
| `src/server/services/marked-copies-clean-up.ts`        | Hourly clean-up of copies, work files and key folders                  |
| `src/server/storage/marked-copies.ts`                  | Copy store: names, disk cap, free-space reserve, age limits            |
| `src/server/repositories/download-marks.ts`            | Marks, keys, mark plans and matching, all scoped to a workspace        |
| `src/server/audio/marking-tool.ts`                     | audiowmark and LAME commands, key file, strength, timeouts             |
| `src/server/audio/short-marks.ts`                      | Planning, adding and finding short marks                               |
| `src/server/audio/levels.ts` | Loudness and midrange of each 50 ms slice, for picking windows |
| `src/server/audio/wav.ts` | Reading and writing WAV sound, the 10 ms fades around marked windows |
| `src/server/audio/programs.ts`                         | Starting the programs safely: no shell, no secrets, lower priority     |
| `src/server/services/listening.ts`, `catalog-page.ts`  | Download start for listening and catalog pages, counting               |
| `src/server/services/pool-downloads.ts`                | Downloads from the track pool: who may, the limit, who downloaded      |
| `src/server/services/listening-media.ts`               | Serving the file behind a signed grant, the retry answer               |
| `src/app/l/[token]/download/`, `src/app/c/[token]/download/` | Download routes and retry pages                                  |
| `src/app/(app)/leaks/`                                 | Find the leak page and upload form                                     |
| `src/app/api/leaks/route.ts`                           | Start a check (`PUT`), read one (`GET ?check=<id>`) or the latest (`GET`) |
| `src/server/db/schema/listening.ts`                    | `download_mark`, `mark_plan`, `watermark_key`                          |
| `Dockerfile` (`audiowmark`, `marking`, `marks-check`, `web`, `worker`) | Building and shipping the programs in both images, and the real-program check |
