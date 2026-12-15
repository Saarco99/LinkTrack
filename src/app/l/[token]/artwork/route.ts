import { streamArtwork } from "@/server/services/listening-media";

/** The track's artwork, served from this origin so no third party sees the visit. */
export async function GET(_request: Request, context: RouteContext<"/l/[token]/artwork">) {
  const { token } = await context.params;
  return streamArtwork({ token });
}
