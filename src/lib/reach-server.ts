import { unstable_rethrow } from "next/navigation";

/** What came of asking the server for something: its answer, or none. */
export type Reached<T> = { reached: true; answer: T } | { reached: false };

/**
 * Runs a Server Action from the browser. Without a connection, or while the
 * server restarts, its promise is rejected, and inside a form or a transition
 * React then replaces the whole page with an error. Here that is a result.
 *
 * `reached: false` does not say that nothing happened: the request may have
 * arrived and only the answer got lost. So nothing is sent again by itself.
 *
 * A redirect and "not found" are errors as well, and go on to Next.js.
 */
export async function reachServer<T>(ask: () => Promise<T> | T): Promise<Reached<T>> {
  try {
    return { reached: true, answer: await ask() };
  } catch (error) {
    unstable_rethrow(error);
    return { reached: false };
  }
}

const PATIENCE_MS = 5000;

/** Whether LinkTrack answers now. Changes nothing, so it may be asked again and again. */
export async function serverAnswers(): Promise<boolean> {
  try {
    const response = await fetch("/api/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * `fetch` for the sign-in library, which answers with an error but lets a lost
 * connection through as an exception: its form then stayed busy for ever.
 */
export const fetchOrUnavailable: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, init);
  } catch {
    return Response.json({ message: "no answer" }, { status: 503 });
  }
};
