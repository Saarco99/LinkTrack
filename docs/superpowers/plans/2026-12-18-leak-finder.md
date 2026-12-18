# Leak finder: implementation plan

Spec: [2026-12-18-leak-finder-design.md](../specs/2026-12-18-leak-finder-design.md).
One branch (`feat/listen-leak-finder`), one commit or more per task, each
passing lint, types and tests. Tests first.

## Shape

| Layer | File | Job |
|---|---|---|
| Rules | `src/server/domain/leaks/*` | Which files can be marked and as what, parsing audiowmark's answer, which formats a check accepts |
| Programs | `src/server/audio/marking-tool.ts` | Starts audiowmark and LAME with a key file, limits, no shell, a bare environment; says whether they are installed |
| Files | `src/server/storage/marked-copies.ts` | `UPLOADS_DIR/.marked/`: finished copies, work files, clean-up, size cap |
| Data | `src/server/repositories/download-marks.ts` | Marks, workspace keys, lookups inside one workspace |
| Flow | `src/server/services/marked-downloads.ts`, `leak-check.ts` | One run per copy, two at once; a check from upload to names |
| Screens | `/leaks`, listening page, campaign header, `/`, `/features`, `/guide`, privacy pages | Only where the tools are installed |

## Data model (one migration, in its own commit)

- `download_mark`: `id`, `workspace_id`, `listen_link_id`, `track_id`, `mark`
  (32 hex characters, unique), `created_at`, `first_downloaded_at`,
  `last_downloaded_at`. Unique per link and track. Both references cascade.
- `watermark_key`: `id`, `workspace_id` (unique), `key_encrypted`,
  timestamps. Purpose `watermark-key`.

`first_downloaded_at` is an addition to the spec: the result says "first
downloaded on", and a mark can exist before a download succeeds. Downloads by
the artist previewing a recipient's page leave it empty.

Deleting a contact keeps its anonymous listening link, so it deletes the
link's marks itself.

## Tasks

1. **Data.** Schema, migration, repository, `keys:rotate`, contact erasure.
   Tests: one mark per link and track under concurrency, unique across
   workspaces, gone with the link and with an erased contact, lookups never
   cross a workspace, key survives a rotation.
2. **Rules.** `planForFile` (WAV, FLAC and AIFF leave as WAV; MP3, OGG and
   Opus as MP3 320; anything else is not marked), `marksFrom` (real, random
   and empty answers), `sniffLeakFormat`. Unit tests.
3. **Programs.** `MarkingTool` with a real and, in tests, an injected
   implementation. Tests: key only in a 0600 file that is gone afterwards,
   bare environment, time limit, exit codes. A second suite,
   `pnpm test:marks`, needs the real programs and runs in Docker.
4. **Copies.** One run per copy, two runs at once, 24 hours, clean-up, size
   cap, free-space check. Tests: simultaneous requests share a run, repeated
   requests get identical bytes, a failure leaves nothing behind.
5. **Downloads.** `/download` prepares the copy first, then counts the
   download and redirects. A failure shows a "try again in a minute" page and
   counts nothing. Tags run on the marked copy.
6. **Finding.** `checkLeak`, `PUT /api/leaks`, `/leaks`, link from Tracks.
7. **Telling people.** Listening page, privacy notice, privacy policy,
   campaign warning for files that can't be marked.
8. **Public pages.** Landing section, features, guide.
9. **Docker, CI, licences, docs.** Build stage, `THIRD_PARTY.md`, the marks
   suite in CI, backup excludes the copies, deploy notes, changelog.
10. **Proof.** Full suites, the production image with the real programs,
    time and memory on 1 CPU and 1 GB, screens at desktop and 390 px.

## Where it can go wrong

1. An unmarked copy leaves quietly. One function decides from the file name;
   the download and the campaign warning both use it, and a file it calls
   markable is either marked or not sent.
2. A clean file "matches". Only a mark stored for this workspace counts.
3. A campaign to 60 people fills the disk with WAV copies. The copies have a
   size cap; the same copy can always be made again, byte for byte.
4. A check or a marking run starves the small server. Runs are limited and
   get a lower priority than the web app.
