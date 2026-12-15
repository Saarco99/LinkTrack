// Bundles the worker and the migration runner into self-contained files for the
// Docker image, so it needs neither node_modules nor a TypeScript runtime.
import { build } from "esbuild";

await build({
  entryPoints: { worker: "worker/index.ts", migrate: "src/server/db/migrate.ts" },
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
  logLevel: "info",
});
