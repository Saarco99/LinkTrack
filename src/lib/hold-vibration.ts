/** The clear buzz when a hold is complete. */
export const HOLD_DONE_BUZZ_MS = 60;

const PULSE = { first: 10, last: 32 };
const PAUSE = { first: 190, last: 60 };

/**
 * What the phone does while a button is held, as `navigator.vibrate` takes it:
 * pulse, pause, pulse… in milliseconds. Phones cannot vibrate harder on
 * request, but a longer pulse feels stronger, so the pulses grow while the
 * pauses shrink, like something being wound up.
 */
export function holdPulses(duration: number): number[] {
  const pattern: number[] = [];
  let spent = 0;
  for (;;) {
    const along = spent / duration;
    const pulse = Math.round(PULSE.first + (PULSE.last - PULSE.first) * along);
    const pause = Math.round(PAUSE.first + (PAUSE.last - PAUSE.first) * along);
    const needed = pattern.length === 0 ? pulse : pause + pulse;
    if (!(spent + needed <= duration)) return pattern;
    if (pattern.length > 0) pattern.push(pause);
    pattern.push(pulse);
    spent += needed;
  }
}
