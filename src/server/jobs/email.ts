import { z } from "zod";

/** One account's sending loop: at most one waiting and one running per account. */
export const EMAIL_DISPATCH_QUEUE = "email.dispatch";
/** Finds accounts with work every minute, so nothing waits on a lost job. */
export const EMAIL_SWEEP_QUEUE = "email.sweep";
export const EMAIL_SWEEP_SCHEDULE = "* * * * *";

/** Messages one job may handle before it hands over to a fresh job. */
const MAX_STEPS_PER_JOB = 20;

export const dispatchJobData = z.object({
  workspaceId: z.uuid(),
  accountId: z.uuid(),
});
export type DispatchJobData = z.infer<typeof dispatchJobData>;

type StepResult =
  | { kind: "idle" | "busy" | "paused" | "continue" }
  | { kind: "wait" | "sent" | "failed" | "retry"; at: Date };

export interface DispatchDeps {
  sendNext: (workspaceId: string, accountId: string) => Promise<StepResult>;
  /** Queues the account's next run; deduplicated per account by the queue. */
  scheduleAt: (data: DispatchJobData, at: Date) => Promise<void>;
  now: () => Date;
}

// A lock held by another worker clears within seconds.
const BUSY_RETRY_MS = 15_000;
// While a run is planned, the sweep cannot add another for that account. One
// planned for tomorrow would keep a daily limit alive that the artist raised.
const LONGEST_WAIT_MS = 60_000;

/**
 * Runs one account's sends until it has to wait, then queues the next run
 * for the moment pace, daily cap or a retry allows it, or for a look at the
 * settings a minute from now if that is sooner. After a send the next step
 * finds the pace slot it reserved and returns `wait`.
 */
export async function runDispatch(data: unknown, deps: DispatchDeps): Promise<void> {
  const job = dispatchJobData.parse(data);
  for (let step = 0; step < MAX_STEPS_PER_JOB; step++) {
    const result = await deps.sendNext(job.workspaceId, job.accountId);
    switch (result.kind) {
      case "continue":
      case "sent":
      case "failed":
      case "retry":
        continue;
      case "idle":
      case "paused":
        return;
      case "busy":
        await deps.scheduleAt(job, new Date(deps.now().getTime() + BUSY_RETRY_MS));
        return;
      case "wait":
        await deps.scheduleAt(
          job,
          new Date(Math.min(result.at.getTime(), deps.now().getTime() + LONGEST_WAIT_MS)),
        );
        return;
    }
  }
  await deps.scheduleAt(job, deps.now());
}

export interface SweepDeps {
  listAccountsWithWork: () => Promise<DispatchJobData[]>;
  scheduleAt: (data: DispatchJobData, at: Date) => Promise<void>;
  now: () => Date;
}

/** Queues a run for every account with waiting messages. */
export async function runSweep(deps: SweepDeps): Promise<number> {
  const accounts = await deps.listAccountsWithWork();
  for (const account of accounts) await deps.scheduleAt(account, deps.now());
  return accounts.length;
}

/** Per account at most one reply check waiting and one running. */
export const REPLY_SYNC_QUEUE = "email.replies";
export const REPLY_SWEEP_QUEUE = "email.replies.sweep";
/** Replies are not urgent; every five minutes is gentle on the mail server. */
export const REPLY_SWEEP_SCHEDULE = "*/5 * * * *";
