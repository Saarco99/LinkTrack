import { z } from "zod";
import { findPrivatePools } from "@/server/auth/session";
import { unavailableResponse } from "@/server/services/listening-media";
import {
  sendPrivateDownload,
  startPrivateDownload,
} from "@/server/services/private-pool-downloads";
import { fileRequest, isFromOurPages, startAnswer } from "../../../../download-answer";

type Context = RouteContext<"/pool/private/tracks/[placeId]/download">;

/** Who asks, and the track's place in the pool; null for everybody and everything else. */
async function whoAndWhat(context: Context) {
  const person = await findPrivatePools();
  const placeId = z.uuid().safeParse((await context.params).placeId);
  return person && placeId.success ? { userId: person.user.id, placeId: placeId.data } : null;
}

/** As in the track pool: makes their copy, counts the download and answers with the file's address. */
export async function POST(request: Request, context: Context) {
  if (!isFromOurPages(request)) return unavailableResponse();
  const wanted = await whoAndWhat(context);
  if (!wanted) return unavailableResponse();
  const started = await startPrivateDownload({ ...wanted, signal: request.signal });
  return startAnswer(started, "/pool/private");
}

/** The file, behind the address that POST gave this person minutes ago. A resumed one never counts again. */
export async function GET(request: Request, context: Context) {
  const wanted = await whoAndWhat(context);
  if (!wanted) return unavailableResponse();
  return sendPrivateDownload({ ...wanted, ...(await fileRequest(request)) });
}
