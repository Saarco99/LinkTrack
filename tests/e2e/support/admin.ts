import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../config";

async function withPool<T>(work: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

/**
 * Sets an account's platform role and two-step flag straight in the e2e
 * database. The admin role is granted from the server command line in real
 * life (`pnpm admin:grant`); its own tests cover that path.
 */
export async function setPlatformAccess(
  userId: string,
  access: { admin: boolean; twoFactor: boolean },
): Promise<void> {
  await withPool((pool) =>
    pool.query(`update "user" set platform_role = $2, two_factor_enabled = $3 where id = $1`, [
      userId,
      access.admin ? "admin" : null,
      access.twoFactor,
    ]),
  );
}

export async function emailOf(userId: string): Promise<string> {
  return withPool(async (pool) => {
    const result = await pool.query<{ email: string }>(`select email from "user" where id = $1`, [
      userId,
    ]);
    const email = result.rows[0]?.email;
    if (!email) throw new Error("no such e2e user");
    return email;
  });
}

/** The site's legal pages are shared by every spec, so a spec leaves none behind. */
export async function clearLegalPages(): Promise<void> {
  await withPool((pool) => pool.query("delete from legal_page"));
}
