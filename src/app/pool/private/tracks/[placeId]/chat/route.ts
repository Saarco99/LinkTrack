import { z } from "zod";
import { findPrivatePools } from "@/server/auth/session";
import { chatFromPrivateTrack } from "@/server/services/pool-chats";
import { chatAnswer } from "../../../../chat-answer";

/** Somebody's chat with the artist of a track in a private pool, or whether they may start one. */
export async function GET(
  request: Request,
  { params }: RouteContext<"/pool/private/tracks/[placeId]/chat">,
) {
  const [person, { placeId }] = await Promise.all([findPrivatePools(), params]);
  const id = z.uuid().safeParse(placeId);
  return chatAnswer(request, person?.user.id ?? null, async () =>
    person && id.success ? chatFromPrivateTrack(person.user.id, id.data) : null,
  );
}
