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
  // Defence in depth for every app page (docs/security-assessment-2026-12-18.md).
  // Listening pages and shared reports are skipped: src/proxy.ts sends their
  // stricter set, and a header set twice would reach the browser twice. HSTS
  // comes from Caddy.
  async headers() {
    return [
      {
        source: "/((?!l/|r/).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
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
    },
  },
};

export default withNextIntl(nextConfig);
