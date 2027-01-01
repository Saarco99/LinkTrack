import { env } from "@/lib/env";

/** A batch is a few milestones and a number; anything bigger is not from our page. */
const MAX_BEACON_BYTES = 2048;

/**
 * What a page of ours reported about listening, or undefined for anything
 * else. Browsers send Origin with these POSTs; another site's page has no
 * business here.
 */
export async function readBeaconBody(
  request: Request,
  maxBytes = MAX_BEACON_BYTES,
): Promise<unknown> {
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(env().APP_URL).origin) return undefined;
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length <= 0 || length > maxBytes) return undefined;
  const text = await request.text();
  if (text.length > maxBytes) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
