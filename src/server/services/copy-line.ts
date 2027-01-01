import type { MarkedFormat } from "@/server/domain/leaks/marking";

/*
 * How far a marked copy is, for whoever waits for it. The bar moves with the
 * sound that passed through the programs, never with a clock. Only how long it
 * will still take is worked out, from how long such copies took before.
 */

/** In the order they begin: to find the quiet places, to cut them out, to read the mark back, to write the file. */
export type CopyStep = "listen" | "cut" | "check" | "write";

/**
 * What each step takes, in milliseconds for a second of sound. Measured on
 * 2027-01-01 with two cores and a track of 7 minutes (docs/marked-downloads.md).
 * The line corrects them with what the copies on this server really took.
 */
const PASS_MS = { listen: 10, cut: 10, write: 40 };
/** The check reads only the few marked seconds, whatever the track's length. */
const CHECK_MS = 4000;
/** For a file whose length nobody has read yet. */
const USUAL_SECONDS = 360;
/** How much one copy changes what the next one is expected to take. */
const LEARNS = 0.3;
/** Too early to say from its own pace how long a copy takes. */
const EARLY = 0.1;

export interface CopyProgress {
  /** Copies that are made before this one. */
  ahead: number;
  /** Of the work, 0 to 99: it is done when the file is there. */
  percent: number;
  /** With those before it. */
  secondsLeft: number;
}

export interface CopyInLine {
  /** Its turn has come. */
  start(): void;
  /** This step is not needed. */
  skip(step: CopyStep): void;
  /** The program has come this far into the sound. */
  heard(step: CopyStep, second: number): void;
  /** Made, or not. Only one that was made says how long copies take. */
  leave(made: boolean): void;
  progress(): CopyProgress;
}

export interface CopyLine {
  join(copy: { soundSeconds: number | null; format: MarkedFormat }): CopyInLine;
}

export function createCopyLine(): CopyLine {
  const line: { msLeft: () => number }[] = [];
  /** What copies take here, as a multiple of the times above. */
  let pace = 1;

  return {
    join({ soundSeconds, format }) {
      const seconds = soundSeconds ?? USUAL_SECONDS;
      const costs: Record<CopyStep, number> = {
        listen: PASS_MS.listen * seconds,
        cut: PASS_MS.cut * seconds,
        // A WAV waits for the check and is then copied as it is. An MP3 is written meanwhile.
        check: format === "wav" ? CHECK_MS : 0,
        write: format === "wav" ? 0 : PASS_MS.write * seconds,
      };
      const done: Record<CopyStep, number> = { listen: 0, cut: 0, check: 0, write: 0 };
      let startedAt: number | null = null;
      let furthest = 0;

      const cost = () => Object.values(costs).reduce((sum, ms) => sum + ms, 0);
      const part = () => {
        let ms = 0;
        for (const step of Object.keys(costs) as CopyStep[]) ms += costs[step] * done[step];
        furthest = Math.max(furthest, ms / cost());
        return furthest;
      };
      const msLeft = () => {
        const left = 1 - part();
        const expected = left * cost() * pace;
        if (startedAt === null || furthest < EARLY) return expected;
        return Math.max(expected, ((Date.now() - startedAt) / furthest) * left);
      };
      const place = { msLeft };
      line.push(place);

      return {
        start: () => {
          startedAt = Date.now();
        },
        skip: (step) => {
          costs[step] = 0;
        },
        heard: (step, second) => {
          done[step] = Math.max(done[step], Math.min(second / seconds, 1));
        },
        leave: (made) => {
          const at = line.indexOf(place);
          if (at >= 0) line.splice(at, 1);
          if (!made || startedAt === null) return;
          pace += LEARNS * ((Date.now() - startedAt) / cost() - pace);
        },
        progress: () => {
          const ahead = Math.max(line.indexOf(place), 0);
          const before = line.slice(0, ahead).reduce((sum, one) => sum + one.msLeft(), 0);
          return {
            ahead,
            percent: Math.min(Math.floor(part() * 100), 99),
            secondsLeft: Math.ceil((before + msLeft()) / 1000),
          };
        },
      };
    },
  };
}
