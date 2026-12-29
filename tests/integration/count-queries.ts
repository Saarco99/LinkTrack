import { Client } from "pg";
import { vi } from "vitest";

/** How many trips to the database `run` makes, also inside a transaction. */
export async function countQueries(run: () => Promise<unknown>): Promise<number> {
  const query = vi.spyOn(Client.prototype, "query");
  try {
    await run();
    return query.mock.calls.length;
  } finally {
    query.mockRestore();
  }
}
