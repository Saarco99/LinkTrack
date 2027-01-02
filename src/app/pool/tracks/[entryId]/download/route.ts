import { z } from "zod";
import { findPoolListener } from "@/server/auth/session";
import { unavailableResponse } from "@/server/services/listening-media";
import { sendPoolDownload, startPoolDownload } from "@/server/services/pool-downloads";
import { fileRequest, isFromOurPages, startAnswer } from "../../../download-answer";

type Context = RouteContext<"/pool/tracks/[entryId]/download">;

/** The listener who asks, and the entry; null for everybody and everything else. */
async function whoAndWhat(context: Context) {
  const listener = await findPoolListener();
  const entryId = z.uuid().safeParse((await context.params).entryId);
  return listener && entryId.success ? { userId: listener.user.id, entryId: entryId.data } : null;
}

/**
 * Makes the listener's copy, counts the download and answers with the address
 * of the file. No server action: that would hold up the next tracks and likes
 * while the copy is made.
 */
export async function POST(request: Request, context: Context) {
  if (!isFromOurPages(request)) return unavailableResponse();
  const wanted = await whoAndWhat(context);
  if (!wanted) return unavailableResponse();
  const started = await startPoolDownload({ ...wanted, signal: request.signal });
  return startAnswer(started, `/pool?track=${wanted.entryId}`);
}

/** The file, behind the address that POST gave this listener minutes ago. A resumed one never counts again. */
export async function GET(request: Request, context: Context) {
  const wanted = await whoAndWhat(context);
  if (!wanted) return unavailableResponse();
  return sendPoolDownload({ ...wanted, ...(await fileRequest(request)) });
}
