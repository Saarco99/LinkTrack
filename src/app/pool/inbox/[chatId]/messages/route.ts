import { z } from "zod";
import { findInbox } from "@/server/auth/session";
import { readChat } from "@/server/services/pool-chats";
import { chatAnswer } from "../../../chat-answer";

/** One chat with its newest messages, or with those before the message `before`. */
export async function GET(
  request: Request,
  { params }: RouteContext<"/pool/inbox/[chatId]/messages">,
) {
  const [owner, { chatId }] = await Promise.all([findInbox(), params]);
  const before = new URL(request.url).searchParams.get("before");
  const asked = z.object({ chatId: z.uuid(), before: z.uuid().nullable() });
  const input = asked.safeParse({ chatId, before });
  return chatAnswer(request, owner?.user.id ?? null, async () => {
    if (!owner || !input.success) return null;
    const who = { userId: owner.user.id, workspaceId: owner.workspaceId };
    return readChat(who, input.data.chatId, input.data.before);
  });
}
