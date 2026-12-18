import { defineConfig } from "vitest/config";

/**
 * The check of the real marking programs. It runs inside the Docker image that
 * ships them (the `marks-check` stage), apart from the other tests, which work
 * on any machine.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/marks/**/*.test.ts"],
    // Minutes, on a slow or emulated machine.
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
