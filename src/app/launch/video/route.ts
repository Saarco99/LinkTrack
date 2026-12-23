import { clientIpFrom } from "@/lib/client-ip";
import { createRateLimiter } from "@/lib/rate-limit";
import { openLaunchVideo } from "@/server/services/launch-video";

/**
 * Seeking makes one request per jump, so the budget is generous; it only stops
 * one address from pulling the file over and over.
 */
const limiter = createRateLimiter({ limit: 120, windowMs: 60_000 });

/** A day: the file changes rarely, and a new one has a new Last-Modified. */
const CACHE = "public, max-age=86400";

/** The home page's launch video, from the file named in LAUNCH_VIDEO_PATH. */
export async function GET(request: Request) {
  if (!limiter.hit(clientIpFrom(request.headers) ?? "unknown").allowed) {
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": "60", "Cache-Control": "no-store" },
    });
  }
  const video = await openLaunchVideo(request.headers.get("range"));
  if (video.kind === "missing") {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (video.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${video.sizeBytes}`, "Cache-Control": "no-store" },
    });
  }
  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": CACHE,
    "Last-Modified": video.modifiedAt.toUTCString(),
  });
  if (video.range === null) {
    headers.set("Content-Length", String(video.sizeBytes));
    return new Response(video.body, { status: 200, headers });
  }
  const { start, end } = video.range;
  headers.set("Content-Length", String(end - start + 1));
  headers.set("Content-Range", `bytes ${start}-${end}/${video.sizeBytes}`);
  return new Response(video.body, { status: 206, headers });
}
