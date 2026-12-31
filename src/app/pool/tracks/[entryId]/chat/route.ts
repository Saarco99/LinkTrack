import { z } from "zod";
import { findPoolListener } from "@/server/auth/session";
import { chatFromTrack } from "@/server/services/pool-chats";
import { chatAnswer } from "../../../chat-answer";

/** The listener's chat with the artist of a track, or whether they may start one. */
export async function GET(
  request: Request,
  { params }: RouteContext<"/pool/tracks/[entryId]/chat">,
) {
  const [listener, { entryId }] = await Promise.all([findPoolListener(), params]);
  const id = z.uuid().safeParse(entryId);
  return chatAnswer(request, listener?.user.id ?? null, async () =>
    listener && id.success ? chatFromTrack(listener.user.id, id.data) : null,
  );
}
