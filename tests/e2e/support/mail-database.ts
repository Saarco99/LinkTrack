import { Pool } from "pg";
import { E2E_MAIL_DATABASE_URL } from "../config";

/** Asks the database of the second instance (playwright.config.ts). */
export async function queryMail<Row extends object>(
  text: string,
  values: unknown[] = [],
): Promise<Row[]> {
  const pool = new Pool({ connectionString: E2E_MAIL_DATABASE_URL, max: 1 });
  try {
    return (await pool.query<Row>(text, values)).rows;
  } finally {
    await pool.end();
  }
}
