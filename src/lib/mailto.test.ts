import { describe, expect, it } from "vitest";
import { TEAM_DEAL_SUBJECT, teamDealMailto } from "./mailto";

describe("teamDealMailto", () => {
  it("opens a new email to support with the team deal subject", () => {
    expect(TEAM_DEAL_SUBJECT).toBe("Team or group deal for LinkTrack");
    expect(teamDealMailto("support@example.com")).toBe(
      "mailto:support@example.com?subject=Team%20or%20group%20deal%20for%20LinkTrack",
    );
  });
});
