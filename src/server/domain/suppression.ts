import type { SuppressionChannel } from "@/server/db/schema/contacts";

/**
 * What the suppression blind index is computed over. The workspace and channel
 * are part of it, so the same address gives unrelated indexes in two
 * workspaces and a database dump cannot link them.
 */
export function suppressionIndexInput(input: {
  workspaceId: string;
  channel: SuppressionChannel;
  value: string;
}): string {
  return [input.workspaceId, input.channel, input.value].join("\u001f");
}
