import { subscribe, unsubscribe } from "node:diagnostics_channel";
import type { Server } from "node:http";

/**
 * The longest one request may take to arrive: a 300 MB file at 0.7 Mbit/s.
 * Headers keep Node's own limit of one minute.
 */
export const REQUEST_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * Node cuts off every request that is not complete after 5 minutes, which on a
 * home connection ends the upload of a large WAV halfway. The standalone
 * Next.js server has no setting for it and creates the server itself, so this
 * takes the server from Node's own channel when a request starts. Returns a
 * function that stops it.
 */
export function allowSlowUploads(timeoutMs = REQUEST_TIMEOUT_MS): () => void {
  const raise = (message: unknown) => {
    const { server } = message as { server: Server };
    server.requestTimeout = timeoutMs;
  };
  subscribe("http.server.request.start", raise);
  return () => {
    unsubscribe("http.server.request.start", raise);
  };
}
