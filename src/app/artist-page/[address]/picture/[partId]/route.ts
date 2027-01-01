import { artistPagePicture } from "@/server/services/artist-pages";

/** The picture of a part, from this server, and only while the part is on the page. */
export async function GET(
  _request: Request,
  context: RouteContext<"/artist-page/[address]/picture/[partId]">,
) {
  const { address, partId } = await context.params;
  return artistPagePicture(address, partId);
}
