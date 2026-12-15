import { streamAudio } from "@/server/services/listening-media";

/**
 * Dropbox-hosted audio, proxied with Range support so the Dropbox link never
 * reaches the browser (ADR-0003, decision 1). Closed links answer 404.
 */
export async function GET(request: Request, context: RouteContext<"/l/[token]/audio">) {
  const { token } = await context.params;
  return streamAudio({ token, range: request.headers.get("range"), signal: request.signal });
}
