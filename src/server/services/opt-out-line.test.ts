import { describe, expect, it } from "vitest";
import messages from "@/i18n/messages/en.json";
import { optOutLineSchema } from "@/server/domain/deliverability-settings";
import { defaultOptOutLine, workspaceOptOutLine } from "./opt-out-line";

describe("defaultOptOutLine", () => {
  it("comes from the translations, with the link on its own line", () => {
    expect(defaultOptOutLine()).toBe(`${messages.optOut.defaultEmailLine}\n{{unsubscribe_url}}`);
  });

  it("is valid wording, so the visible opt-out link is always there", () => {
    expect(optOutLineSchema.parse(defaultOptOutLine())).toBe(defaultOptOutLine());
  });

  it("is what a workspace without its own wording uses", () => {
    expect(workspaceOptOutLine(null, true)).toBe(defaultOptOutLine());
    expect(workspaceOptOutLine("Rather not?\n{{unsubscribe_url}}", true)).toBe(
      "Rather not?\n{{unsubscribe_url}}",
    );
  });

  it("is left out when the artist turned the line off", () => {
    expect(workspaceOptOutLine(null, false)).toBeNull();
    expect(workspaceOptOutLine("Rather not?\n{{unsubscribe_url}}", false)).toBeNull();
  });
});
