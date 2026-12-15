# syntax=docker/dockerfile:1
# Two runtime images from one build: `web` (Next.js) and `worker` (pg-boss jobs
# and the migration runner). docker-compose.yml picks the target per service.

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

FROM node:${NODE_VERSION}-alpine AS web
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

FROM node:${NODE_VERSION}-alpine AS worker
WORKDIR /app
ENV NODE_ENV=production \
    MIGRATIONS_DIR=/app/migrations
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/src/server/db/migrations ./migrations
USER node
CMD ["node", "--enable-source-maps", "dist/worker.cjs"]
