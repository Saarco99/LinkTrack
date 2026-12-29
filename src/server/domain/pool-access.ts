/** `off`: nothing of the pool exists. `testers`: only for the addresses named. `open`: for everybody. */
export const POOL_MODES = ["off", "testers", "open"] as const;
export type PoolMode = (typeof POOL_MODES)[number];

/** Whether the pool exists for this address (ADR-0007, "Opening step by step"). */
export function poolOpenTo(
  email: string,
  pool: { mode: PoolMode; testers: readonly string[] },
): boolean {
  if (pool.mode === "open") return true;
  return pool.mode === "testers" && pool.testers.includes(email.trim().toLowerCase());
}
