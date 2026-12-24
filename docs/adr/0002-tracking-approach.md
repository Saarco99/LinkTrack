# ADR-0002: Tracking approach

- **Status:** Accepted
- **Date:** 2026-12-15
- **Deciders:** maintainer

## Context

Artists want to know whether each recipient listened, how far, and what they thought. The common answers to "did they open it" are unreliable or invasive:

- **Email open pixels** are faked by Apple Mail Privacy Protection, which preloads images for many recipients. Pixels also hurt deliverability and are a third-party-style tracker inside a personal email.
- **Link scanners** (Microsoft Defender Safe Links, Gmail and corporate gateways) fetch links before the person does. A server-side `GET` therefore does not mean a human opened anything.
- **Platform stats** (SoundCloud, Dropbox) do not break plays down per listener.

Recipients are also people with rights (CLAUDE.md §2.4): tracking must be disclosed, minimal and first-party.

## Decision

1. **The per-recipient listening page `/l/{token}` is the only source of truth** for opens and listening. Each recipient gets their own unguessable token (`crypto.randomBytes`, at least 16 bytes, base64url). Only a hash of the token is stored. Links can be revoked and can expire.
2. **No tracking pixels.** Emails contain no images used for tracking. If pixel opens are ever added, they are off by default and labelled "unreliable" in the UI.
3. **No third-party scripts** on the listening page: no analytics, no fonts or CDNs, no tag managers. The only third-party origins allowed by its Content Security Policy are the SoundCloud widget and the audio host. All events go to LinkTrack's own endpoints.
4. **A server `GET` never counts as an open.** A `page_view` counts only when a client-side beacon fires after the page renders, with the tab visible (Page Visibility API), and the request does not come from a known bot or scanner.
5. **Bot and scanner filtering** runs on the server for every event:
   - a user-agent classifier (known crawlers, link-preview bots, security scanners, headless browsers), kept as a pure, tested function with a list we can update,
   - requests without the per-page session id issued at render time are dropped,
   - impossible sequences (progress without `play_start`, events faster than the audio could play) are dropped,
   - the artist's own visits (logged-in session) are never counted.
6. **Event model:** `page_view`, `play_start`, `progress_25/50/75`, `complete`, `listen_seconds`, `download`, `feedback`, `reply`. Listen depth comes from the SoundCloud Widget API (`PLAY`, `PLAY_PROGRESS`, `FINISH`) or HTML5 audio events (`play`, `timeupdate`, `ended`). Events are de-duplicated per session. Raw events are kept, and aggregates per recipient are computed from them.
7. **Minimal data:** only a salted, regularly rotated **hash of the IP** and a coarse user-agent class (for example "desktop / mobile / bot") are stored. No raw IPs, no fingerprinting, no cross-site identifiers. Raw events stay until the artist deletes them (changed 2026-12-24, ADR-0003; first planned with a retention period). Aggregates are kept.
8. **Disclosure:** the listening page shows a one-line notice ("This page records listening activity so the artist can see your feedback") linking to a privacy page the instance owner can edit.
9. **Confidentiality:** tokens, secret-link tokens and audio URLs never reach logs, analytics or error reports. The logger redacts them (see ADR-0001). Downloads go through `/l/{token}/download`, which logs the event and then redirects to a short-lived URL.
10. **Abuse resistance:** `/l/*` routes are rate-limited, and invalid, expired and revoked tokens all get the same response, so tokens cannot be probed.

## Consequences

- "Opened" in LinkTrack means a person loaded the page in a visible tab, not that an email client fetched something. Numbers will look lower than pixel-based tools, and they will be true. The UI must explain this.
- A recipient who reads the email but never clicks shows no activity. That is accepted.
- Recipients who block JavaScript are not counted. That is accepted. The page still plays audio where the host allows it.
- The bot list needs maintenance. It is data, covered by tests, and easy to update in a PR.
- The rules make the listening page a first-class, security-sensitive part of the app. Changes to it follow the checklist in CLAUDE.md §10.

## Note of 2026-12-17: the SoundCloud link

Some recipients prefer SoundCloud to the listening page. The merge field `{{soundcloud_link}}` therefore points at `/l/{token}/soundcloud`, a hand-off page with the same token, instead of at soundcloud.com. The same rules apply:

- A GET records nothing, because link scanners fetch every link in an email. The page posts to `/l/{token}/soundcloud/open` from a visible tab, and only that answer carries the SoundCloud URL.
- The press is stored as a `soundcloud_open` event and sets `listen_link.soundcloud_opened_at`. It counts as an open and never as a play, because LinkTrack cannot see what happens on soundcloud.com. The UI calls it "Went to SoundCloud".
- Without JavaScript the button still leads to SoundCloud, and the press is not counted.
- Only a stored SoundCloud track link can be a destination, so the page cannot redirect anywhere else.

## Alternatives considered

- **Open pixels:** unreliable (Apple Mail Privacy Protection) and invasive. Rejected.
- **Counting server-side hits on the link:** inflated by scanners. Rejected.
- **Third-party analytics (GA, Plausible Cloud, etc.):** sends recipient data to a third party and breaks the no-trackers rule. Rejected.
- **Browser fingerprinting to de-duplicate:** invasive and against the minimal-data rule. Session ids issued per page load are enough.
