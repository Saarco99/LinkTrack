import { describe, expect, it } from "vitest";
import { computeSentStats } from "./sent-stats";

describe("computeSentStats", () => {
  it("calculates outcome rates against sent messages and sums each account's remaining cap", () => {
    expect(
      computeSentStats({
        sentLast7Days: 2,
        sentLast30Days: 4,
        sentRecipients: 10,
        opened: 8,
        played: 6,
        completed: 3,
        feedback: 2,
        replied: 1,
        accounts: [
          { dailyCap: 50, usedInWindow: 12 },
          { dailyCap: 20, usedInWindow: 20 },
        ],
      }),
    ).toEqual({
      sentLast7Days: 2,
      sentLast30Days: 4,
      openRate: 80,
      playRate: 60,
      completionRate: 30,
      feedbackRate: 20,
      replyRate: 10,
      emailsLeftToday: 38,
    });
  });

  it("returns zero rates without sent messages and never reports a negative cap", () => {
    expect(
      computeSentStats({
        sentLast7Days: 0,
        sentLast30Days: 0,
        sentRecipients: 0,
        opened: 0,
        played: 0,
        completed: 0,
        feedback: 0,
        replied: 0,
        accounts: [{ dailyCap: 50, usedInWindow: 56 }],
      }),
    ).toEqual({
      sentLast7Days: 0,
      sentLast30Days: 0,
      openRate: 0,
      playRate: 0,
      completionRate: 0,
      feedbackRate: 0,
      replyRate: 0,
      emailsLeftToday: 0,
    });
  });
});
