/** Postgres SQLSTATE codes the app reacts to. */
export const PG_UNIQUE_VIOLATION = "23505";
export const PG_FOREIGN_KEY_VIOLATION = "23503";
export const PG_CHECK_VIOLATION = "23514";

/**
 * The SQLSTATE of a failed query. Drizzle wraps driver errors, so the code is
 * on the error itself or on its cause.
 */
export function pgErrorCode(error: unknown): string | undefined {
  const driverError = findDriverError(error);
  return driverError?.code;
}

/** The constraint a failed query broke, such as a unique key's name. */
export function pgConstraintName(error: unknown): string | undefined {
  const constraint = findDriverError(error)?.constraint;
  return typeof constraint === "string" ? constraint : undefined;
}

function findDriverError(error: unknown): { code: string; constraint?: unknown } | undefined {
  for (let current: unknown = error, depth = 0; current && depth < 3; depth++) {
    if (typeof current !== "object") return undefined;
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return { code: candidate.code, constraint: candidate.constraint };
    }
    current = candidate.cause;
  }
  return undefined;
}
