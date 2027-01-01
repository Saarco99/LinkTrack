/** The work never started, because others held every place for too long. */
export class NoFreePlaceError extends Error {
  constructor() {
    super("waited too long for a free place");
    this.name = "NoFreePlaceError";
  }
}

export interface RunLimit {
  /** `maxWaitMs` counts instead of the one of the limit. */
  run<T>(work: () => Promise<T>, options?: { maxWaitMs?: number }): Promise<T>;
}

/**
 * Lets at most `max` pieces of work run at once in this process; the others
 * wait in order. With `maxWaitMs`, work that waited that long is refused.
 */
export function createRunLimit(max: number, options: { maxWaitMs?: number } = {}): RunLimit {
  let running = 0;
  const waiting: (() => void)[] = [];

  function enter(maxWaitMs: number | undefined): Promise<void> {
    if (running < max) {
      running += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      waiting.push(start);
      if (maxWaitMs !== undefined) {
        timer = setTimeout(() => {
          waiting.splice(waiting.indexOf(start), 1);
          reject(new NoFreePlaceError());
        }, maxWaitMs);
      }
    });
  }

  function leave(): void {
    // The place goes straight to the next in line, so `running` stays right.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }

  return {
    async run(work, { maxWaitMs = options.maxWaitMs } = {}) {
      await enter(maxWaitMs);
      try {
        return await work();
      } finally {
        leave();
      }
    },
  };
}
