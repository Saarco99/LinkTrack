import { headers } from "next/headers";
import { NONCE_HEADER } from "@/lib/listen-security";
import { lookCss, lookOf, type LookColors } from "@/server/domain/listening-look";

/**
 * The artist's colours for the whole page. Recipient pages allow no inline
 * style without this response's nonce, so the proxy passes it along. The rule
 * holds nothing but colours that `lookCss` checked.
 */
export async function LookStyle({ look }: { look: LookColors | null }) {
  if (!look) return null;
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return <style nonce={nonce}>{lookCss(lookOf(look).palette)}</style>;
}
