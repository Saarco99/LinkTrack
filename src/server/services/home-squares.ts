import "server-only";
import { homePeriodRange, type HomeSquareKey } from "@/server/domain/home-squares";
import { countActivity, type HomeSummary } from "@/server/repositories/home";
import {
  getHomeSquaresChoice,
  type HomeSquaresChoice,
} from "@/server/repositories/member-preferences";
import { getWorkspaceTimeZone } from "@/server/repositories/workspace-time-zone";

export interface HomeSquares {
  choice: HomeSquaresChoice;
  values: { key: HomeSquareKey; value: number }[];
  /** The artist's, which the dates go by. */
  timeZone: string;
}

/** The member's squares with their numbers: only the chosen ones are counted. */
export async function getHomeSquares(
  workspaceId: string,
  userId: string,
  summary: HomeSummary,
  now: Date,
): Promise<HomeSquares> {
  const [choice, timeZone] = await Promise.all([
    getHomeSquaresChoice(workspaceId, userId),
    getWorkspaceTimeZone(workspaceId),
  ]);
  const range = homePeriodRange(choice.period, now, timeZone);
  const count = async (key: HomeSquareKey) => {
    switch (key) {
      case "tracks":
        return summary.tracks;
      case "contacts":
        return summary.contacts;
      case "awaiting":
        return summary.awaitingApproval;
      default:
        return countActivity(workspaceId, key, range, summary.isSample);
    }
  };
  const values = await Promise.all(
    choice.squares.map(async (key) => ({ key, value: await count(key) })),
  );
  return { choice, values, timeZone };
}
