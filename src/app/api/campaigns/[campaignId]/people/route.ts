import { z } from "zod";
import { findMember } from "@/server/auth/session";
import { MAX_PICKS } from "@/server/domain/campaign-recipients";
import { CANDIDATE_LIMIT, listRecipientCandidates } from "@/server/repositories/campaigns";

function answer(status: number, body: Record<string, unknown> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const filters = z.object({
  q: z.string().max(200).default(""),
  tag: z.string().max(50).default(""),
  genre: z.string().max(50).default(""),
  /** To pick a whole list: as many people as can be added at once, not only what a page shows. */
  whole: z.literal("1").optional(),
});

/**
 * The people a campaign can have, for an artist with more contacts than the
 * people step loads at once: its search and its lists ask here.
 */
export async function GET(
  request: Request,
  context: RouteContext<"/api/campaigns/[campaignId]/people">,
) {
  const member = await findMember();
  if (!member) return answer(401);
  const campaignId = z.uuid().safeParse((await context.params).campaignId);
  const query = filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!campaignId.success || !query.success) return answer(400);
  const limit = query.data.whole ? MAX_PICKS : CANDIDATE_LIMIT;
  const people = await listRecipientCandidates(
    member.membership.workspaceId,
    campaignId.data,
    { query: query.data.q, tag: query.data.tag, genre: query.data.genre },
    limit,
  );
  return answer(200, { people, complete: people.length < limit });
}
