/**
 * Reads a list of plain sentences from the messages (`t.raw(...)` returns
 * whatever JSON is there). Anything but strings is dropped, so a mistake in a
 * translation file shows as a missing line, not a crash.
 */
export function messageList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}
