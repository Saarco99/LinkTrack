import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema/index.ts",
  out: "./src/server/db/migrations",
  casing: "snake_case",
  strict: true,
  verbose: true,
  dbCredentials: {
    // Only needed by drizzle-kit commands that talk to the database (studio, check).
    url: process.env.DATABASE_URL ?? "",
  },
});
