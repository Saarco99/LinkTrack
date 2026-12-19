# Third-party programs in the Docker image

The packages LinkTrack is built with are listed in `package.json`, each with
its own licence. This page is about the separate programs in the `web` image
that mark downloads (the leak finder), and LAME in the `worker` image, which
makes the lighter MP3 copies that listening pages stream. LinkTrack starts them
as programs of their own, with files in and files out. It does not link to them
or contain their code, and it works without them: downloads then carry no mark,
and uploaded WAV files stream as they are.

| Program | Version | Licence | Used for | Source |
|---|---|---|---|---|
| audiowmark | 0.6.5 | GPL, version 3 or later | Hides a mark in a download and finds it again | <https://github.com/swesterfeld/audiowmark/releases/tag/0.6.5> |
| zita-resampler | 1.11.2 | GPL, version 3 or later | A library audiowmark needs | <https://kokkinizita.linuxaudio.org/linuxaudio/> |
| LAME | 3.100 (Alpine package `lame`) | LGPL, version 2 or later | Writes marked MP3 files (web image) and the MP3 stream copies (worker image) | <https://lame.sourceforge.io/> |

audiowmark also uses these libraries from Alpine Linux packages: FFTW
(GPL 2 or later), libgcrypt (LGPL 2.1 or later), libsndfile (LGPL 2.1 or later)
and mpg123 (LGPL 2.1). Their sources are linked from
<https://pkgs.alpinelinux.org/packages>.

The `Dockerfile` downloads audiowmark and zita-resampler from the addresses
above, checks them against fixed SHA-256 checksums and builds them. The only
changes are to settings in zita-resampler's `Makefile`: it is built for every
machine of the same kind instead of only the one it is built on, and with its
ARM code on ARM machines.

Building the image for your own server needs nothing more. If you give the
built image to others, these licences ask you to offer them the sources too.
