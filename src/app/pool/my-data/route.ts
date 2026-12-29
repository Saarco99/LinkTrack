import { findListener } from "@/server/auth/session";
import { listenerData } from "@/server/services/listeners";

/** The account and listener side of the person who asks, as a file. */
export async function GET() {
  const listener = await findListener();
  const data = listener && (await listenerData(listener.user.id));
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
