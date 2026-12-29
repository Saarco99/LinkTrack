import { z } from "zod";
import { requireAdmin } from "@/server/auth/admin";
import { unavailableResponse } from "@/server/services/listening-media";
import { streamForAdmin } from "@/server/services/pool-reports";

/** A reported track for the admin who decides about it, also after it left the pool. */
export async function GET(request: Request, context: RouteContext<"/admin/pool/[trackId]/audio">) {
  await requireAdmin();
  const trackId = z.uuid().safeParse((await context.params).trackId);
  if (!trackId.success) return unavailableResponse();
  return streamForAdmin(trackId.data, request.headers.get("range"));
}
