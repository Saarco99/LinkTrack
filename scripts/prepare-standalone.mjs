// `output: "standalone"` leaves static assets out of .next/standalone. Copy them
// in so `pnpm start` (node .next/standalone/server.js) serves a complete app.
import { cpSync, existsSync } from "node:fs";

cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
if (existsSync("public")) cpSync("public", ".next/standalone/public", { recursive: true });
