import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDatabase } from "../support/database";
import {
  E2E_AUTH_SECRET,
  E2E_BASE_URL,
  E2E_DATABASE_URL,
  E2E_ENCRYPTION_KEY,
  E2E_MAIL_DATABASE_URL,
  E2E_PERSONAL_DATABASE_URL,
  E2E_UPLOADS_DIR,
} from "./config";

const FAKE_PROGRAMS = fileURLToPath(new URL("./fake-programs", import.meta.url));
const LEAK_WORKER = fileURLToPath(new URL("./support/leak-worker.ts", import.meta.url));

/**
 * Find the leak's checks run in the worker. The suite runs only that part of
 * it, beside the main server, with the same database, uploads folder and
 * stand-in marking programs. Only what it needs reaches it: no real secret
 * from .env.
 */
function startLeakWorker(): Promise<ChildProcess> {
  const child = spawn(
    path.resolve("node_modules/.bin/tsx"),
    ["--conditions=react-server", LEAK_WORKER],
    {
      env: {
        PATH: [FAKE_PROGRAMS, process.env.PATH].join(path.delimiter),
        HOME: process.env.HOME ?? "",
        NODE_ENV: "production",
        DATABASE_URL: E2E_DATABASE_URL,
        APP_URL: E2E_BASE_URL,
        AUTH_SECRET: E2E_AUTH_SECRET,
        ENCRYPTION_KEY: E2E_ENCRYPTION_KEY,
        UPLOADS_DIR: E2E_UPLOADS_DIR,
        LOG_LEVEL: "warn",
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the leak worker did not start")), 60_000);
    child.once("exit", (code) => reject(new Error(`the leak worker stopped (${code})`)));
    child.stdout?.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk);
      if (chunk.toString().includes("leak worker ready")) {
        clearTimeout(timer);
        resolve(child);
      }
    });
  });
}

export default async function globalSetup() {
  await resetTestDatabase(E2E_DATABASE_URL, "_e2e");
  await resetTestDatabase(E2E_MAIL_DATABASE_URL, "_e2e");
  await resetTestDatabase(E2E_PERSONAL_DATABASE_URL, "_e2e");
  const worker = await startLeakWorker();
  return () => {
    worker.kill("SIGTERM");
  };
}
