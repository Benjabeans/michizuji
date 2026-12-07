/**
 * A one-at-a-time queue whose tasks start at least `gapMs` apart: for services that allow one
 * request per second. A task aborted while it waits leaves the queue without using a turn; one
 * aborted while running is left to its own signal (its request has gone out, so the turn counts).
 */

/** The error fetch throws for an aborted request, made the same way here. */
export function abortError(signal?: AbortSignal): unknown {
  return signal?.reason ?? new DOMException('The search was replaced by a newer one.', 'AbortError');
}

export function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';
}

export type Gate = <T>(task: () => Promise<T>, signal?: AbortSignal) => Promise<T>;

export function createGate(gapMs: number, now: () => number = () => Date.now()): Gate {
  interface Job {
    run: () => Promise<void>;
  }
  const queue: Job[] = [];
  let lastStart = -Infinity;
  /** True from the moment a job leaves the queue until its task settles. */
  let busy = false;
  let waiting: { job: Job; timer: ReturnType<typeof setTimeout> } | null = null;

  const pump = () => {
    if (busy) return;
    const job = queue.shift();
    if (!job) return;
    busy = true;
    const timer = setTimeout(
      () => {
        waiting = null;
        lastStart = now();
        void job.run().finally(() => {
          busy = false;
          pump();
        });
      },
      Math.max(0, lastStart + gapMs - now()),
    );
    waiting = { job, timer };
  };

  return <T>(task: () => Promise<T>, signal?: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(abortError(signal));
      const onAbort = () => {
        const i = queue.indexOf(job);
        if (i >= 0) {
          queue.splice(i, 1);
          reject(abortError(signal));
        } else if (waiting?.job === job) {
          clearTimeout(waiting.timer);
          waiting = null;
          busy = false;
          reject(abortError(signal));
          pump();
        }
      };
      const job: Job = {
        run: () =>
          Promise.resolve()
            .then(task)
            .then(resolve, reject)
            .finally(() => signal?.removeEventListener('abort', onAbort)),
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      queue.push(job);
      pump();
    });
}
