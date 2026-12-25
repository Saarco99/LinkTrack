# syntax=docker/dockerfile:1
# Two runtime images from one build: `web` (Next.js) and `worker` (pg-boss jobs
# and the migration runner). docker-compose.yml picks the target per service.
# `marks-check` is a test: it marks and reads real files with the programs that
# both images ship (the web image marks downloads, the worker checks leaked
# files and makes stream copies: audiowmark unpacks FLAC and AIFF, LAME writes
# the MP3, and flac packs uploads that the web image unpacks for downloads).

ARG NODE_VERSION=26

FROM node:${NODE_VERSION}-alpine AS base
# Node 25+ no longer ships corepack, so pnpm is installed with npm, pinned to
# the version in package.json#packageManager.
RUN npm install -g pnpm@12.29.0
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm build && pnpm worker:build

# audiowmark hides and finds the marks in downloads. It is not packaged for
# Alpine, so it is built here with the one library it needs that is missing.
# Both are programs of their own with their own licences: see THIRD_PARTY.md.
FROM node:${NODE_VERSION}-alpine AS audiowmark
ARG ZITA_RESAMPLER_VERSION=1.11.2
ARG ZITA_RESAMPLER_SHA256=aa5c54e696069af26f3f1fed4a963113cc1237cddfd57ae5842abcb1acd5492c
ARG AUDIOWMARK_VERSION=0.6.5
ARG AUDIOWMARK_SHA256=12dd0232e47f29521c91d9d642183b3ca4145be61d353c4dc6d1c6cd7c388a4b
RUN apk add --no-cache build-base fftw-dev libgcrypt-dev libsndfile-dev mpg123-dev pkgconf xz zstd
WORKDIR /src
# The author's site is a small one; Debian keeps the same file. The checksum
# decides which download is good, wherever it came from.
RUN for url in \
      "https://kokkinizita.linuxaudio.org/linuxaudio/downloads/zita-resampler-${ZITA_RESAMPLER_VERSION}.tar.xz" \
      "https://deb.debian.org/debian/pool/main/z/zita-resampler/zita-resampler_${ZITA_RESAMPLER_VERSION}.orig.tar.xz"; \
    do wget -q -T 30 -O zita.tar.xz "$url" \
      && echo "${ZITA_RESAMPLER_SHA256}  zita.tar.xz" | sha256sum -c - && break; \
      rm -f zita.tar.xz; \
    done \
    && mkdir zita && tar -xJf zita.tar.xz -C zita --strip-components=1 \
    # Built for any machine of this kind, not only for the one building it, and
    # with the code for its processor: the Makefile assumes Intel or AMD.
    && sed -i 's/-march=native//; s/ldconfig/true/' zita/source/Makefile \
    && if [ "$(uname -m)" = aarch64 ]; then \
         sed -i 's/-DENABLE_SSE2/-DENABLE_NEON/' zita/source/Makefile; \
       fi \
    && make -C zita/source -j"$(nproc)" \
    && make -C zita/source install PREFIX=/usr LIBDIR=/usr/lib
RUN wget -q -T 60 -O audiowmark.tar.zst \
      "https://github.com/swesterfeld/audiowmark/releases/download/${AUDIOWMARK_VERSION}/audiowmark-${AUDIOWMARK_VERSION}.tar.zst" \
    && echo "${AUDIOWMARK_SHA256}  audiowmark.tar.zst" | sha256sum -c - \
    && mkdir audiowmark && zstd -dc audiowmark.tar.zst | tar -x -C audiowmark --strip-components=1 \
    && cd audiowmark && ./configure --prefix=/usr && make -j"$(nproc)" \
    && make install-strip DESTDIR=/out \
    && mkdir -p /out/usr/lib && cp -L /usr/lib/libzita-resampler.so.1 /out/usr/lib/ \
    && strip --strip-unneeded /out/usr/lib/libzita-resampler.so.1

FROM node:${NODE_VERSION}-alpine AS marking
RUN apk add --no-cache fftw-single-libs flac lame libgcrypt libsndfile libstdc++ mpg123-libs
COPY --from=audiowmark /out/usr/bin/audiowmark /usr/bin/
COPY --from=audiowmark /out/usr/lib/libzita-resampler.so.1 /usr/lib/
# Fails the build when a library is missing, instead of the first download.
RUN audiowmark --version && lame --version && flac --version

FROM marking AS marks-check
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json vitest.marks.config.ts ./
COPY src ./src
COPY tests/marks ./tests/marks
RUN node_modules/.bin/vitest run --config vitest.marks.config.ts

FROM marking AS web
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# Owned by node so the uploads volume, created empty from this folder, is writable.
RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
USER node
EXPOSE 3000
CMD ["node", "server.js"]

# Built on `marking` like the web image: audiowmark looks for marks in files
# dropped on Find the leak and unpacks FLAC and AIFF uploads, LAME makes the
# lighter MP3 copies that listening pages stream instead, and flac packs the
# WAV and AIFF uploads (THIRD_PARTY.md).
FROM marking AS worker
WORKDIR /app
ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/migrations
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/src/server/db/migrations ./migrations
# Owned by node like in the web image, whichever of the two first mounts the
# uploads volume.
RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
USER node
CMD ["node", "--enable-source-maps", "dist/worker.cjs"]
