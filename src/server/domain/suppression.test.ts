import { describe, expect, it } from "vitest";
import { suppressionIndexInput } from "./suppression";

const workspaceId = "6f1c1c1e-0000-4000-8000-000000000001";

describe("suppressionIndexInput", () => {
  it("separates workspace, channel and value so they cannot run together", () => {
    expect(suppressionIndexInput({ workspaceId, channel: "email", value: "dj@example.com" })).toBe(
      `${workspaceId}\u001femail\u001fdj@example.com`,
    );
  });

  it("differs per workspace and per channel", () => {
    const base = { workspaceId, channel: "email" as const, value: "dj@example.com" };
    const inputs = new Set([
      suppressionIndexInput(base),
      suppressionIndexInput({ ...base, workspaceId: "6f1c1c1e-0000-4000-8000-000000000002" }),
      suppressionIndexInput({ ...base, channel: "soundcloud" }),
    ]);
    expect(inputs.size).toBe(3);
  });
});
