import { findInbox } from "@/server/auth/session";
import { listenerData } from "@/server/services/listeners";

/** The account of the person who asks and what it did in the pool, as a file. An artist's has their chats. */
export async function GET() {
  const owner = await findInbox();
  const data = owner && (await listenerData(owner.user.id, owner.workspaceId));
  if (!data) return new Response(null, { status: 401, headers: { "Cache-Control": "no-store" } });
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": 'attachment; filename="linktrack-my-data.json"',
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
