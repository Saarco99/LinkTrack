import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  // CLAUDE.md already points agents at the docs bundled in node_modules/next/dist/docs.
  agentRules: false,
  experimental: {
    // Dependency upgrades go through Dependabot PRs, not agent reminders in AGENTS.md.
    agentUpgrade: false,
  },
  poweredByHeader: false,
  // Caddy compresses (deploy/Caddyfile). Next.js does it for each small piece
  // of a page as it streams, which made some pages ten times bigger.
  compress: false,
  // Fixed at build time, so starting a built copy with it set changes nothing:
  // only a build made for the tests accepts the test licence key
  // (src/server/licence/keys.ts).
  env: { LINKTRACK_TEST_BUILD: process.env.LINKTRACK_TEST_BUILD === "1" ? "1" : "" },
  // Defence in depth for every app page.
  // Listening pages, shared reports and invitations (src/proxy.ts) and artist pages
  // (src/app/artist-page) are skipped: they send their own stricter set, and a
  // header set twice would reach the browser twice. HSTS comes from Caddy.
  async headers() {
    return [
      {
        source: "/((?!l/|r/|join/|@|%40).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // The typefaces of artist pages. A changed file gets a new name.
        source: "/fonts/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
  // The dev badge sat on top of the sidebar logo.
  devIndicators: { position: "bottom-right" },
  // ImapFlow requires pino, which Next.js always keeps external. pnpm does not
  // hoist pino, so ImapFlow is loaded by Node too, where its own require of
  // pino resolves.
  serverExternalPackages: ["imapflow"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
      // The app's texts for the browser, picked while building.
      "**/i18n/app-texts/*.ts": {
        loaders: [path.resolve("scripts/app-texts-loader.mjs")],
        as: "*.js",
      },
    },
  },
};

export default withNextIntl(nextConfig);
