import "server-only";
import { getPoolLine } from "@/server/repositories/pool-line";
import { poolIsOpenToEverybody } from "./listeners";
import { openListenLinkForRender } from "./listening";

/**
 * Whether the page of this link may say "Hear more new music. Free." once the
 * person answered (#372): the pool is open to everybody and the artist did not
 * turn the line off. Nothing is counted or stored about it.
 */
export async function poolLineOfListenToken(token: string): Promise<boolean> {
  if (!poolIsOpenToEverybody()) return false;
  const link = await openListenLinkForRender(token);
  return link !== null && getPoolLine(link.workspaceId);
}
