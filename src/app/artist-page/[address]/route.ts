import { findArtistPage } from "@/server/services/artist-pages";
import { missingPage, pageResponse, toPage } from "../respond";

/** An artist's public page, linktrack.app/@name. `src/proxy.ts` leads here. */
export async function GET(_request: Request, context: RouteContext<"/artist-page/[address]">) {
  const { address } = await context.params;
  // A phone makes the first letter a capital, and a flyer may have them all.
  const name = address.toLowerCase();
  const page = await findArtistPage(name);
  if (!page) return missingPage();
  if (page.kind === "moved") return toPage(page.address);
  return name === address ? pageResponse(page) : toPage(name);
}
