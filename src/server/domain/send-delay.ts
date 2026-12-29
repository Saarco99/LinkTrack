/** The wheel turns in steps of five minutes: the pace moves an email by about as much anyway. */
export const SEND_DELAY_STEP_MINUTES = 5;
/** Six days, 23 hours and 55 minutes, the most the wheel shows. */
export const MAX_SEND_DELAY_MINUTES = 7 * 24 * 60 - SEND_DELAY_STEP_MINUTES;

/** How the wheel shows a delay. */
export interface DelayParts {
  days: number;
  hours: number;
  minutes: number;
}

export function delayParts(total: number): DelayParts {
  return {
    days: Math.floor(total / (24 * 60)),
    hours: Math.floor(total / 60) % 24,
    minutes: total % 60,
  };
}

export const delayMinutes = ({ days, hours, minutes }: DelayParts): number =>
  (days * 24 + hours) * 60 + minutes;

/** "1 day 3 h", from the texts of one part each; parts that are zero are left out. */
export function delayText(
  total: number,
  part: (unit: keyof DelayParts, values: { count: number }) => string,
): string {
  const parts = delayParts(total);
  return (["days", "hours", "minutes"] as const)
    .filter((unit) => parts[unit] > 0)
    .map((unit) => part(unit, { count: parts[unit] }))
    .join(" ");
}

/** What the wheel starts with: the delay they all have already, or an hour. */
export function startDelay(delays: readonly (number | null)[]): number {
  const [first] = delays;
  return first != null && delays.every((delay) => delay === first) ? first : 60;
}
