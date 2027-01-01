# Third-party programs and assets

The packages LinkTrack is built with are listed in `package.json`, each with
its own licence. This page is about the separate programs that mark downloads
and find the marks again (the leak finder), in the `web` and `worker` images,
LAME, which also makes the lighter MP3 copies that listening pages stream, and
flac, which packs WAV and AIFF uploads. LinkTrack starts them
as programs of their own, with files in and files out. It does not link to them
or contain their code, and it works without them: downloads then carry no mark,
uploaded WAV files stream as they are, and uploads are kept as they are.

| Program | Version | Licence | Used for | Source |
|---|---|---|---|---|
| audiowmark | 0.6.5 | GPL, version 3 or later | Hides a mark in a download and finds it again | <https://github.com/swesterfeld/audiowmark/releases/tag/0.6.5> |
| zita-resampler | 1.11.2 | GPL, version 3 or later | A library audiowmark needs | <https://kokkinizita.linuxaudio.org/linuxaudio/> |
| LAME | 3.100 (Alpine package `lame`) | LGPL, version 2 or later | Writes marked MP3 files (web image) and the MP3 stream copies (worker image); in both images | <https://lame.sourceforge.io/> |
| flac | 1.5.0 (Alpine package `flac`) | GPL, version 2 or later; its library libFLAC is BSD 3-clause | Packs WAV and AIFF uploads (worker image) and unpacks them for downloads (web image); in both images | <https://xiph.org/flac/> |

audiowmark also uses these libraries from Alpine Linux packages: FFTW
(GPL 2 or later), libgcrypt (LGPL 2.1 or later), libsndfile (LGPL 2.1 or later)
and mpg123 (LGPL 2.1). Their sources are linked from
<https://pkgs.alpinelinux.org/packages>.

The `Dockerfile` downloads audiowmark and zita-resampler from the addresses
above, checks them against fixed SHA-256 checksums and builds them. The only
changes are to settings in zita-resampler's `Makefile`: it is built for every
machine of the same kind instead of only the one it is built on, and with its
ARM code on ARM machines.

## Fonts

The heading fonts an artist can pick for their listening pages (Geist Serif,
Geist Mono and Geist Pixel Circle, next to the app's own Geist Sans and Geist
Pixel Square) come from the `geist` package (version in `pnpm-lock.yaml`) under
the SIL Open Font License 1.1 (`node_modules/geist/LICENSE.txt`). They are
built into the app and served from the server's own address; no page asks a
font service for anything.

The artist pages use Anton (© 2020 The Anton Project Authors) and Instrument
Sans (© 2022 The Instrument Sans Project Authors), both under the SIL Open Font
License 1.1. The Latin and Latin Extended files and their licences are in
`public/fonts`, and are served from the server's own address too.

The `*-card-v1.ttf` files there are for the picture that chats show with an
artist page. They hold the bold letters of Anton, Instrument Sans and, for
Greek, Cyrillic and Hebrew, Open Sans (© 2020 The Open Sans Project Authors,
the same licence), cut down with `pyftsubset` from the files of Google Fonts.

These programs keep their own licences. LinkTrack's licence (FSL-1.1-ALv2)
does not cover them, and theirs does not cover LinkTrack.

Building the image for your own server needs nothing more. If you give the
built image to others, these licences ask you to offer them the sources too.

## Fonts, logos and lists inside the app

These come with LinkTrack itself, so they are part of every copy of the app.

| What | Licence | Where | Source |
|---|---|---|---|
| Geist Sans and Geist Pixel fonts (`geist` package) | SIL Open Font License 1.1, © 2023 Vercel with basement.studio | `src/app/layout.tsx` | <https://github.com/vercel/geist-font> |
| Anton | SIL Open Font License 1.1, © 2020 The Anton Project Authors | `public/fonts/anton-*`, on artist pages | <https://github.com/googlefonts/AntonFont> |
| Instrument Sans | SIL Open Font License 1.1, © 2022 The Instrument Sans Project Authors | `public/fonts/instrument-sans-*`, on artist pages | <https://github.com/Instrument/instrument-sans> |
| Open Sans | SIL Open Font License 1.1, © 2020 The Open Sans Project Authors | `public/fonts/open-sans-*`, in the picture that chats show with an artist page | <https://github.com/googlefonts/opensans> |
| `sharp` with libvips | Apache-2.0; the library libvips is LGPL-3.0-or-later and loaded as a file of its own | Reads and writes pictures on the server | <https://github.com/lovell/sharp> |
| Lucide icons (`lucide-react` package) | ISC | Some buttons and menus | <https://lucide.dev> |
| Country flags (`country-flag-icons` 1.6.20) | MIT, © 2020 @catamphetamine; the full text is in the file | `src/components/phone/flags.svg`, next to a contact's phone number | <https://gitlab.com/catamphetamine/country-flag-icons> |
| Throwaway email domain list | CC0 1.0 (public domain) | `src/server/domain/disposable-domains.ts`, made by `scripts/update-disposable-domains.mjs` | <https://github.com/disposable-email-domains/disposable-email-domains> |
| SoundCloud logo | A trademark of SoundCloud, not covered by LinkTrack's licence | `src/components/soundcloud/soundcloud-logo-white.png`, shown unaltered next to data read from SoundCloud, as SoundCloud asks | <https://developers.soundcloud.com> |

The pixel icons in `src/components/pixel/` and the LinkTrack icon
(`src/app/icon.svg`) were drawn for LinkTrack.

