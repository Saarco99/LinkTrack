// Bundles the worker, the migration runner and the admin commands into
// self-contained files for the Docker image, so it needs neither node_modules
// nor a TypeScript runtime.
import { build } from "esbuild";

await build({
  entryPoints: {
    worker: "worker/index.ts",
    migrate: "src/server/db/migrate.ts",
    "keys-rotate": "src/server/cli/keys-rotate.ts",
    "auth-reset-password": "src/server/cli/auth-reset-password.ts",
    "admin-grant": "src/server/cli/admin-grant.ts",
    "check-settings": "src/server/cli/check-settings.ts",
  },
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  target: "node26",
  format: "cjs",
  sourcemap: true,
  tsconfig: "tsconfig.json",
  // Optional native binding that pg only loads when asked to.
  external: ["pg-native"],
  // The worker runs server code only: this resolves `server-only` to its
  // empty module, the way Next.js does for server components.
  conditions: ["react-server"],
  // These bundles are never test builds: the test licence key stays refused
  // whatever the environment says when they run (src/server/licence/keys.ts).
  define: { "process.env.LINKTRACK_TEST_BUILD": '""' },
  logLevel: "info",
});
