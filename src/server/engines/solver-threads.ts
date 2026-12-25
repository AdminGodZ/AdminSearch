// Runs the searches of the automated checks (anubis.ts, altcha.ts and
// brave-pow.ts) on worker threads. The server's own thread stays free, and
// so does Node's thread pool, which file and DNS access need.
//
// Threads are started per check: they are ready within about 30 ms, and
// checks are too rare to keep them around.

import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

/** Leaves one core to the server. */
const THREADS = Math.max(1, Math.min(4, availableParallelism() - 1));
/**
 * Longer than a search waits for its engine: the pass that a slow solve
 * earns still helps the next search.
 */
const TIME_LIMIT_MS = 10_000;

/**
 * An automated check that was not passed. The message is logged, so it never
 * holds text from a page.
 */
export class CheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckError";
  }
}

export type SearchTools<Answer> = {
  /** The next unit of work: 0, 1, 2, ... Each goes to one thread only. */
  claim: () => number;
  found: (answer: Answer) => void;
  crypto: typeof import("node:crypto");
};

/**
 * Resolves with the first `needed` answers. There are fewer when the threads
 * ran out of work or time. `search` runs from its source code, so it must
 * not use anything from outside its own body.
 */
export async function solveOnThreads<Input, Answer>(
  search: (input: Input, tools: SearchTools<Answer>) => void,
  input: Input,
  needed = 1,
  timeLimitMs = TIME_LIMIT_MS,
): Promise<Answer[]> {
  const source = `
    const { parentPort, workerData } = require("node:worker_threads");
    const next = new Int32Array(workerData.next);
    (${search})(workerData.input, {
      claim: () => Atomics.add(next, 0, 1),
      found: (answer) => parentPort.postMessage(answer),
      crypto: require("node:crypto"),
    });`;
  const workerData = { input, next: new SharedArrayBuffer(4) };
  const answers: Answer[] = [];
  const workers: Worker[] = [];
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  // Marked as handled: a thread can fail while the next one cannot start.
  promise.catch(() => undefined);
  const timer = setTimeout(resolve, timeLimitMs);
  let running = THREADS;

  try {
    while (workers.length < THREADS) {
      const worker = new Worker(source, { eval: true, workerData });
      workers.push(worker);
      worker.on("message", (answer: Answer) => {
        if (answers.length < needed) answers.push(answer);
        if (answers.length === needed) resolve();
      });
      worker.on("error", reject);
      worker.on("exit", () => {
        running -= 1;
        if (running === 0) resolve();
      });
    }
    await promise;
    // A copy, because answers can still arrive until the threads have ended.
    return [...answers];
  } finally {
    clearTimeout(timer);
    for (const worker of workers) void worker.terminate();
  }
}
