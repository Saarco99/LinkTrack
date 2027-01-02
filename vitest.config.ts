import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { integrationEnv } from "./tests/integration/config.ts";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      "server-only": fileURLToPath(new URL("./tests/support/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.{ts,tsx}", "worker/**/*.test.{ts,tsx}"],
          exclude: ["**/*.int.test.{ts,tsx}", "**/node_modules/**"],
        },
      },
      {
        // Needs Postgres: `docker compose -f docker-compose.dev.yml up -d`.
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.int.test.{ts,tsx}"],
          globalSetup: ["tests/integration/global-setup.ts"],
          setupFiles: ["tests/integration/setup.ts"],
          env: integrationEnv,
          // One database for the whole run; files share it in sequence.
          fileParallelism: false,
          // GitHub's machines are at times several times slower than usual.
          testTimeout: 20_000,
        },
      },
    ],
  },
});
