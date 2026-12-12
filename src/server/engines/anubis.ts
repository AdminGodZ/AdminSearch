// Solver for Anubis (github.com/TecharoHQ/anubis) proof-of-work pages.
//
// The project owner chose to let engines pass this automated challenge: it is
// the same computation a browser performs without any human input. It is
// never used for human CAPTCHAs (image puzzles, reCAPTCHA, hCaptcha,
// Turnstile); those stay reported as blocks.
//
// Protocol ("fast" and "slow" algorithms, v1.2x): the page embeds
// `<script id="anubis_challenge" type="application/json">` holding
// `{ rules: { algorithm, difficulty }, challenge: { id, randomData } }`. The
// client finds the first decimal nonce for which
// sha256(randomData + nonce) starts with `difficulty` hex zeros, then GETs
// `<basePrefix>/.within.website/x/cmd/anubis/api/pass-challenge` with
// id, response (hex hash), nonce, redir and elapsedTime (ms). The server
// sets its pass cookie and redirects to `redir`. The challenge's test cookie
// must already be in the cookie jar, so the pass request has to go through
// the same client that received the challenge.
//
// "metarefresh" and "preact" challenges are not proof-of-work and are not
// handled here.

import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

import type { EngineHttpRequest, EngineHttpResponse } from "./types.ts";

export const ANUBIS_PASS_PATH =
  "/.within.website/x/cmd/anubis/api/pass-challenge";
/** Default cap: 6 hex zeros is ~16.7M hashes on average. */
export const DEFAULT_MAX_DIFFICULTY = 6;
/** Hard ceiling regardless of options: the search only checks one word. */
const ABSOLUTE_MAX_DIFFICULTY = 8;
/** Attempts per main-thread chunk; ~5 ms between yields. */
const CHUNK_ATTEMPTS = 20_000;
const MAX_THREADS = 4;

export type AnubisChallenge = {
  /** Anubis release, for example "v1.26.4", when the page says so. */
  version?: string;
  algorithm: "fast" | "slow";
  difficulty: number;
  /** Challenge id sent back on submit (absent on very old releases). */
  id?: string;
  /** The string the nonce is appended to before hashing. */
  randomData: string;
  /** Path prefix Anubis is mounted under, usually "". */
  basePrefix: string;
};

export type AnubisSolution = {
  nonce: number;
  /** Lowercase hex sha256 of randomData + nonce. */
  hash: string;
  elapsedMs: number;
};

export type SolveOptions = {
  signal?: AbortSignal;
  /** Refuse challenges above this many leading hex zeros. Default 6. */
  maxDifficulty?: number;
  /** Give up after this long. */
  timeLimitMs?: number;
  /**
   * Worker threads to search with. 0 searches on the main thread in small
   * chunks, yielding to the event loop between them. Default: up to 4,
   * leaving one core free.
   */
  threads?: number;
};

export class AnubisError extends Error {
  constructor(message: string) {
    super(`anubis: ${message}`);
    this.name = "AnubisError";
  }
}

function readJsonScript(html: string, id: string): unknown {
  const pattern = new RegExp(
    `<script[^>]*\\bid=["']?${id}["']?[^>]*>([\\s\\S]*?)</script>`,
    "iu",
  );
  const match = pattern.exec(html);

  if (!match) {
    return undefined;
  }

  try {
    return JSON.parse(match[1] ?? "");
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Reads the proof-of-work challenge embedded in an Anubis page. Returns
 * undefined when the page is not an Anubis page or uses a challenge type
 * that is not proof-of-work.
 */
export function parseAnubisChallenge(
  html: string,
): AnubisChallenge | undefined {
  if (!html.includes("anubis_challenge")) {
    return undefined;
  }

  const data = readJsonScript(html, "anubis_challenge");

  if (!isRecord(data) || !isRecord(data.rules)) {
    return undefined;
  }

  const { rules, challenge } = data;
  const algorithm = rules.algorithm;
  const difficulty = Number(rules.difficulty);

  if (algorithm !== "fast" && algorithm !== "slow") {
    return undefined;
  }

  if (!Number.isInteger(difficulty) || difficulty < 0) {
    return undefined;
  }

  // Releases before 1.20 embedded the random data as a bare string.
  const randomData =
    typeof challenge === "string"
      ? challenge
      : isRecord(challenge) && typeof challenge.randomData === "string"
        ? challenge.randomData
        : undefined;

  if (!randomData) {
    return undefined;
  }

  const id =
    isRecord(challenge) && typeof challenge.id === "string"
      ? challenge.id
      : undefined;
  const version = readJsonScript(html, "anubis_version");
  const basePrefix = readJsonScript(html, "anubis_base_prefix");

  return {
    version: typeof version === "string" ? version : undefined,
    algorithm,
    difficulty,
    id,
    randomData,
    basePrefix:
      typeof basePrefix === "string" ? basePrefix.replace(/\/+$/u, "") : "",
  };
}

/**
 * Tries `count` nonces start, start + step, ... and returns
 * [nonce, hexHash] for the first whose sha256(prefix + nonce) has
 * `difficulty` leading hex zeros, or null.
 *
 * Self-contained on purpose (no outer references): its source is also
 * shipped to worker threads via Function#toString. The prefix is hashed
 * once into a midstate, so each attempt costs one or two block
 * compressions, about twice as fast as node:crypto with its per-call
 * overhead.
 */
export function searchAnubisNonces(
  prefix: string,
  difficulty: number,
  start: number,
  step: number,
  count: number,
): [number, string] | null {
  const K = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const W = new Int32Array(64);

  const compress = (
    H: Int32Array,
    block: Uint8Array,
    offset: number,
    out: Int32Array,
  ) => {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      W[i] =
        (block[j] << 24) |
        (block[j + 1] << 16) |
        (block[j + 2] << 8) |
        block[j + 3];
    }

    for (let i = 16; i < 64; i++) {
      const w15 = W[i - 15];
      const w2 = W[i - 2];
      const s0 =
        ((w15 >>> 7) | (w15 << 25)) ^
        ((w15 >>> 18) | (w15 << 14)) ^
        (w15 >>> 3);
      const s1 =
        ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }

    let a = H[0];
    let b = H[1];
    let c = H[2];
    let d = H[3];
    let e = H[4];
    let f = H[5];
    let g = H[6];
    let h = H[7];

    for (let i = 0; i < 64; i++) {
      const S1 =
        ((e >>> 6) | (e << 26)) ^
        ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 =
        ((a >>> 2) | (a << 30)) ^
        ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }

    out[0] = (H[0] + a) | 0;
    out[1] = (H[1] + b) | 0;
    out[2] = (H[2] + c) | 0;
    out[3] = (H[3] + d) | 0;
    out[4] = (H[4] + e) | 0;
    out[5] = (H[5] + f) | 0;
    out[6] = (H[6] + g) | 0;
    out[7] = (H[7] + h) | 0;
  };

  const bytes = new TextEncoder().encode(prefix);
  const fullBlocks = Math.floor(bytes.length / 64);
  const midstate = new Int32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);

  for (let i = 0; i < fullBlocks; i++) {
    compress(midstate, bytes, i * 64, midstate);
  }

  const rest = bytes.subarray(fullBlocks * 64);
  const tail = new Uint8Array(128);
  const state = new Int32Array(8);
  // Leading zero hex digits checked against the first output word.
  const shift = 32 - 4 * difficulty;

  for (let n = 0, nonce = start; n < count; n++, nonce += step) {
    const digits = String(nonce);
    const used = rest.length + digits.length;
    const blocks = used + 9 > 64 ? 2 : 1;
    const bits = (bytes.length + digits.length) * 8;

    tail.fill(0);
    tail.set(rest, 0);

    for (let i = 0; i < digits.length; i++) {
      tail[rest.length + i] = digits.charCodeAt(i);
    }

    tail[used] = 0x80;
    const end = blocks * 64;
    tail[end - 4] = (bits >>> 24) & 0xff;
    tail[end - 3] = (bits >>> 16) & 0xff;
    tail[end - 2] = (bits >>> 8) & 0xff;
    tail[end - 1] = bits & 0xff;

    compress(midstate, tail, 0, state);

    if (blocks === 2) {
      compress(state, tail, 64, state);
    }

    if (shift >= 32 || state[0] >>> shift === 0) {
      let hex = "";

      for (let i = 0; i < 8; i++) {
        hex += (state[i] >>> 0).toString(16).padStart(8, "0");
      }

      if (hex.startsWith("0".repeat(difficulty))) {
        return [nonce, hex];
      }
    }
  }

  return null;
}

function defaultThreads() {
  try {
    return Math.max(0, Math.min(MAX_THREADS, availableParallelism() - 1));
  } catch {
    return 0;
  }
}

function abortReason(signal: AbortSignal) {
  return signal.reason instanceof Error
    ? signal.reason
    : new AnubisError("aborted");
}

async function solveOnMainThread(
  prefix: string,
  difficulty: number,
  signal: AbortSignal,
): Promise<[number, string]> {
  for (let start = 0; ; start += CHUNK_ATTEMPTS) {
    if (signal.aborted) {
      throw abortReason(signal);
    }

    const found = searchAnubisNonces(
      prefix,
      difficulty,
      start,
      1,
      CHUNK_ATTEMPTS,
    );

    if (found) {
      return found;
    }

    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const search = ${searchAnubisNonces.toString()};
const { prefix, difficulty, start, step } = workerData;
parentPort.postMessage(search(prefix, difficulty, start, step, Number.POSITIVE_INFINITY));
`;

function solveWithWorkers(
  prefix: string,
  difficulty: number,
  threads: number,
  signal: AbortSignal,
): Promise<[number, string]> {
  return new Promise((resolve, reject) => {
    const workers: Worker[] = [];
    let settled = false;
    let failed = 0;

    const finish = (error: unknown, result?: [number, string]) => {
      if (settled) {
        return;
      }

      settled = true;
      signal.removeEventListener("abort", onAbort);

      for (const worker of workers) {
        void worker.terminate();
      }

      if (result) {
        resolve(result);
      } else {
        reject(error);
      }
    };

    const onAbort = () => finish(abortReason(signal));

    if (signal.aborted) {
      onAbort();
      return;
    }

    signal.addEventListener("abort", onAbort, { once: true });

    try {
      // Nonce lanes interleave like the browser client's workers.
      for (let start = 0; start < threads; start++) {
        const worker = new Worker(WORKER_SOURCE, {
          eval: true,
          workerData: { prefix, difficulty, start, step: threads },
        });
        workers.push(worker);
        worker.unref();
        worker.on("message", (result: [number, string] | null) => {
          if (result) {
            finish(undefined, result);
          }
        });
        worker.on("error", (error) => {
          failed += 1;

          if (failed === threads) {
            finish(error);
          }
        });
      }
    } catch (error) {
      finish(error);
    }
  });
}

/**
 * Finds a nonce for the challenge without blocking the event loop: on
 * worker threads by default, or in short main-thread chunks that yield
 * between each other. Rejects when the difficulty is above the cap, on
 * abort, and when the time limit runs out.
 */
export async function solveAnubisChallenge(
  challenge: AnubisChallenge,
  options: SolveOptions = {},
): Promise<AnubisSolution> {
  const maxDifficulty = Math.min(
    options.maxDifficulty ?? DEFAULT_MAX_DIFFICULTY,
    ABSOLUTE_MAX_DIFFICULTY,
  );

  if (challenge.difficulty > maxDifficulty) {
    throw new AnubisError(
      `difficulty ${challenge.difficulty} is above the cap of ${maxDifficulty}`,
    );
  }

  const signals = [
    options.signal,
    AbortSignal.timeout(options.timeLimitMs ?? 60_000),
  ];
  const signal = AbortSignal.any(
    signals.filter((value): value is AbortSignal => value !== undefined),
  );
  signal.throwIfAborted();

  const started = performance.now();
  const threads = options.threads ?? defaultThreads();
  let found: [number, string];

  if (threads > 0) {
    try {
      found = await solveWithWorkers(
        challenge.randomData,
        challenge.difficulty,
        threads,
        signal,
      );
    } catch {
      if (signal.aborted) {
        throw abortReason(signal);
      }
      // Workers unavailable in this runtime: search on the main thread.
      found = await solveOnMainThread(
        challenge.randomData,
        challenge.difficulty,
        signal,
      );
    }
  } else {
    found = await solveOnMainThread(
      challenge.randomData,
      challenge.difficulty,
      signal,
    );
  }

  return {
    nonce: found[0],
    hash: found[1],
    elapsedMs: Math.round(performance.now() - started),
  };
}

/**
 * Builds the pass-challenge request. Send it through the same cookie jar
 * that received the challenge; the server answers with its pass cookie and
 * a redirect to `redirect` (default: the challenged page).
 *
 * The page controls `basePrefix`, so the request must be checked: it has to
 * go to the challenged page's own origin under the Anubis pass path, and
 * `redir` has to stay on that origin too. Anything else throws AnubisError
 * instead of sending the solution (and the jar's cookies) elsewhere.
 */
export function submitAnubisSolution(
  challenge: AnubisChallenge,
  solution: AnubisSolution,
  options: { pageUrl: string; redirect?: string },
): EngineHttpRequest {
  const page = new URL(options.pageUrl);

  // A path prefix only: "", "/anubis", "/a/b". No scheme, host ("//x"),
  // backslashes, dot segments, query or fragment.
  if (
    !/^(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)*$/u.test(challenge.basePrefix) ||
    /(?:^|\/)\.{1,2}(?:\/|$)/u.test(challenge.basePrefix)
  ) {
    throw new AnubisError(
      `refusing base prefix ${JSON.stringify(challenge.basePrefix.slice(0, 80))}`,
    );
  }

  const url = new URL(
    `${challenge.basePrefix}${ANUBIS_PASS_PATH}`,
    page.origin,
  );

  if (url.origin !== page.origin || !url.pathname.endsWith(ANUBIS_PASS_PATH)) {
    throw new AnubisError(`refusing to submit to ${url.origin}`);
  }

  let redirect: URL;

  try {
    redirect = new URL(options.redirect ?? page.href, page);
  } catch {
    throw new AnubisError("invalid redirect");
  }

  if (redirect.origin !== page.origin) {
    throw new AnubisError(`refusing redirect to ${redirect.origin}`);
  }

  if (challenge.id) {
    url.searchParams.set("id", challenge.id);
  }

  url.searchParams.set("response", solution.hash);
  url.searchParams.set("nonce", String(solution.nonce));
  url.searchParams.set("redir", redirect.href);
  url.searchParams.set("elapsedTime", String(Math.max(1, solution.elapsedMs)));

  return {
    url: url.href,
    method: "GET",
    headers: { referer: page.href },
  };
}

export type AnubisPassResult =
  | { passed: true; response: EngineHttpResponse; solution: AnubisSolution }
  | { passed: false; reason: string; solution?: AnubisSolution };

/**
 * Parses, solves and submits the challenge in `challenged`. Passed means
 * Anubis accepted the solution (it redirected) and no new challenge came
 * back; `response` is whatever the redirect target served, which callers
 * should still check for their own block pages. Exactly one attempt; never
 * loops.
 */
export async function passAnubisChallenge(
  challenged: EngineHttpResponse,
  fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
  options: SolveOptions & { redirect?: string } = {},
): Promise<AnubisPassResult> {
  const challenge = parseAnubisChallenge(challenged.body);

  if (!challenge) {
    return { passed: false, reason: "no proof-of-work challenge on the page" };
  }

  const target = { pageUrl: challenged.url, redirect: options.redirect };

  // Check where the solution would go before spending any work on it.
  try {
    submitAnubisSolution(
      challenge,
      { nonce: 0, hash: "", elapsedMs: 0 },
      target,
    );
  } catch (error) {
    return {
      passed: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  let solution: AnubisSolution;

  try {
    solution = await solveAnubisChallenge(challenge, options);
  } catch (error) {
    return {
      passed: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  const request = submitAnubisSolution(challenge, solution, target);

  const response = await fetchPage(request);
  // An accepted solution gets the pass cookie and a redirect to `redir`; a
  // rejected one is answered by Anubis itself at the pass URL.
  const redirected =
    (response.status >= 300 && response.status < 400) ||
    new URL(response.url, request.url).pathname !==
      new URL(request.url).pathname;

  if (!redirected) {
    return {
      passed: false,
      reason: `pass-challenge rejected the solution (HTTP ${response.status})`,
      solution,
    };
  }

  if (response.body.includes("anubis_challenge")) {
    return {
      passed: false,
      reason: "challenged again after submitting",
      solution,
    };
  }

  return { passed: true, response, solution };
}
