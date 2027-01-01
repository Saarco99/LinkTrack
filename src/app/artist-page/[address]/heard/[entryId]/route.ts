import { countPagePlay } from "@/server/services/artist-page-visits";
import { nothingToSay, pageVisitor } from "../../../visitor";

/** Somebody heard more than 5 seconds of a track on a page. */
export async function POST(
  request: Request,
  context: RouteContext<"/artist-page/[address]/heard/[entryId]">,
) {
  const { address, entryId } = await context.params;
  const visitor = await pageVisitor(request, address);
  if (visitor) await countPagePlay({ ...visitor, entryId });
  return nothingToSay();
}
