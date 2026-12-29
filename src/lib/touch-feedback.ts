/** Does nothing where a website may not vibrate, such as on an iPhone. */
export function vibrate(pattern: number | number[]) {
  navigator.vibrate?.(pattern);
}

export const wantsLessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
