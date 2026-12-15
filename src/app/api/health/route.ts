import { connection } from "next/server";
import { logger } from "@/lib/logger";
import { getPool } from "@/server/db/client";

// Used by the Docker healthcheck. Reports only up/down: no versions, no config.
export async function GET() {
  await connection();
  try {
    await getPool().query("select 1");
    return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logger.error("health check failed", { component: "web", error });
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
