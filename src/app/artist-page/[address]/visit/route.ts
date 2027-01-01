import { countPageVisit } from "@/server/services/artist-page-visits";
import { nothingToSay, pageVisitor } from "../../visitor";

/** Somebody looked at a page. */
export async function POST(
  request: Request,
  context: RouteContext<"/artist-page/[address]/visit">,
) {
  const { address } = await context.params;
  const visitor = await pageVisitor(request, address);
  if (visitor) await countPageVisit(visitor);
  return nothingToSay();
}
