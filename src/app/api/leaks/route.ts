import { z } from "zod";
import { env } from "@/lib/env";
import { findMember } from "@/server/auth/session";
import type { LeakStartError } from "@/server/domain/leaks/checks";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";
import { leakCheck, startLeakCheck } from "@/server/services/leak-checks";
import { marksAreOn } from "@/server/services/marked-downloads";

function answer(status: number, body: Record<string, unknown> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** The file name travels percent-encoded in a header, since the body is the file. */
function fileNameFrom(request: Request): string | null {
  const raw = request.headers.get("x-file-name");
  if (raw === null) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

const STATUS: Record<LeakStartError, number> = {
  not_available: 404,
  running: 409,
  too_many: 429,
  empty: 400,
  too_large: 413,
  not_audio: 415,
  storage_full: 507,
};

/**
 * Starts a check of a file the artist found online. Only this app's own pages
 * may call it: browsers always send Origin with PUT (CSRF).
 */
export async function PUT(request: Request) {
  if (request.headers.get("origin") !== new URL(env().APP_URL).origin) return answer(403);
  const member = await findMember();
  if (!member) return answer(401);
  const declared = Number(request.headers.get("content-length") ?? Number.NaN);
  const started = await startLeakCheck(member.membership.workspaceId, {
    fileName: fileNameFrom(request),
    body: request.body,
    declaredBytes: Number.isSafeInteger(declared) && declared >= 0 ? declared : null,
  });
  return started.ok
    ? answer(202, { check: started.check })
    : answer(STATUS[started.error], { error: started.error });
}

const checkId = z.uuid().nullable();

/**
 * One check of the workspace (`?check=<id>`), asked for again and again while
 * it runs, or the latest. A check the server does not know comes back as
 * interrupted, so the page never waits for it forever.
 */
export async function GET(request: Request) {
  const member = await findMember();
  if (!member) return answer(401);
  if (!(await marksAreOn())) return answer(404);
  const id = checkId.safeParse(new URL(request.url).searchParams.get("check"));
  if (!id.success) return answer(400);
  const { workspaceId } = member.membership;
  return answer(200, {
    check: await leakCheck(workspaceId, id.data),
    timeZone: await getWorkspaceTimeZone(workspaceId),
  });
}
