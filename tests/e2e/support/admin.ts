import { Pool } from "pg";
import { E2E_DATABASE_URL, E2E_MAIL_DATABASE_URL } from "../config";

async function withPool<T>(
  work: (pool: Pool) => Promise<T>,
  connectionString = E2E_DATABASE_URL,
): Promise<T> {
  const pool = new Pool({ connectionString, max: 1 });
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
  access: { admin: boolean; twoFactor: boolean; secondInstance?: boolean },
): Promise<void> {
  await withPool(
    (pool) =>
      pool.query(`update "user" set platform_role = $2, two_factor_enabled = $3 where id = $1`, [
        userId,
        access.admin ? "admin" : null,
        access.twoFactor,
      ]),
    access.secondInstance ? E2E_MAIL_DATABASE_URL : E2E_DATABASE_URL,
  );
}

export async function emailOf(
  userId: string,
  options: { secondInstance?: boolean } = {},
): Promise<string> {
  return withPool(
    async (pool) => {
      const result = await pool.query<{ email: string }>(`select email from "user" where id = $1`, [
        userId,
      ]);
      const email = result.rows[0]?.email;
      if (!email) throw new Error("no such e2e user");
      return email;
    },
    options.secondInstance ? E2E_MAIL_DATABASE_URL : E2E_DATABASE_URL,
  );
}

/** Marks the account's address as confirmed; its own spec covers the link in the email. */
export async function confirmEmail(
  userId: string,
  options: { secondInstance?: boolean } = {},
): Promise<void> {
  await withPool(
    (pool) => pool.query(`update "user" set email_verified = true where id = $1`, [userId]),
    options.secondInstance ? E2E_MAIL_DATABASE_URL : E2E_DATABASE_URL,
  );
}

/** The site's legal pages are shared by every spec, so a spec leaves none behind. */
export async function clearLegalPages(): Promise<void> {
  for (const url of [E2E_DATABASE_URL, E2E_MAIL_DATABASE_URL]) {
    await withPool((pool) => pool.query("delete from legal_page"), url);
  }
}

/** Forgets the payment company and every purchase, on the instance that has plans. */
export async function clearBilling(): Promise<void> {
  await withPool(
    (pool) =>
      pool.query(
        "delete from billing_connection; delete from workspace_subscription; delete from billing_event",
      ),
    E2E_MAIL_DATABASE_URL,
  );
}

/** Puts the plans back to the defaults in the code, on both instances. */
export async function clearPlanSettings(): Promise<void> {
  for (const url of [E2E_DATABASE_URL, E2E_MAIL_DATABASE_URL]) {
    await withPool((pool) => pool.query("delete from plan_catalog"), url);
  }
}
