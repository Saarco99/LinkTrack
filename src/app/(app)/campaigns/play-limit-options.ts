import { PLAY_LIMIT_CHOICES } from "@/server/domain/listening/access";

/**
 * "No limit" first, then the play limits an artist can pick. A limit set
 * some other way (an older choice) stays in the list so it is not lost.
 */
export function playLimitOptions(
  none: string,
  label: (count: number) => string,
  current: number | null = null,
): { value: string; label: string }[] {
  const counts: number[] = [...PLAY_LIMIT_CHOICES];
  if (current !== null && !counts.includes(current)) counts.push(current);
  return [
    { value: "", label: none },
    ...counts.sort((a, b) => a - b).map((count) => ({ value: String(count), label: label(count) })),
  ];
}
