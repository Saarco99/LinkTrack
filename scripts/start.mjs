// Runs the standalone build (`pnpm start`). The standalone server changes its
// working directory to .next/standalone, so a relative UPLOADS_DIR such as the
// default ./data/uploads would point inside the build and uploaded audio would
// go missing. Resolve it from where `pnpm start` runs first.
import path from "node:path";

process.env.UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR ?? "./data/uploads");

await import("../.next/standalone/server.js");
