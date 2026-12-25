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
// client finds a decimal nonce for which
// sha256(randomData + nonce) starts with `difficulty` hex zeros, then GETs
// `<basePrefix>/.within.website/x/cmd/anubis/api/pass-challenge` with
// id, response (hex hash), nonce, redir and elapsedTime (ms). The server
// sets its pass cookie and redirects to `redir`. The challenge's test cookie
// must already be in the cookie jar, so the pass request has to go through
// the same client that received the challenge.
//
// "metarefresh" and "preact" challenges are not proof-of-work and are not
// handled here.

import { type Sha256Kernel, sha256Kernel } from "./sha256-simd.ts";
import {
  CheckError,
  type SearchTools,
  solveOnThreads,
} from "./solver-threads.ts";
import type { EngineHttpRequest, EngineHttpResponse } from "./types.ts";

export const ANUBIS_PASS_PATH =
  "/.within.website/x/cmd/anubis/api/pass-challenge";
/**
 * In hex zeros. Startpage asks for 6, which is 16.7 million hashes on
 * average and takes well under a second; 7 is 16 times as much.
 */
const MAX_DIFFICULTY = 7;

export type AnubisChallenge = {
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

/**
 * The JSON in the page's `<script id="...">`. Walks the script elements
 * once, so a broken or hostile page never costs more than its length: one
 * pattern for tag, id and content backtracks for minutes on such a page.
 */
function readJsonScript(html: string, id: string): unknown {
  const hasId = new RegExp(`\\bid=["']?${id}(?:["'\\s]|$)`, "u");
  let start = html.indexOf("<script");

  while (start >= 0) {
    const open = html.indexOf(">", start);
    const close = open < 0 ? -1 : html.indexOf("</script", open);

    if (close < 0) {
      return undefined;
    }

    if (hasId.test(html.slice(start, open))) {
      try {
        return JSON.parse(html.slice(open + 1, close));
      } catch {
        return undefined;
      }
    }

    start = html.indexOf("<script", close);
  }

  return undefined;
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
  const difficulty = rules.difficulty;

  if (algorithm !== "fast" && algorithm !== "slow") {
    return undefined;
  }

  if (
    typeof difficulty !== "number" ||
    !Number.isInteger(difficulty) ||
    difficulty < 0
  ) {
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
  const basePrefix = readJsonScript(html, "anubis_base_prefix");

  return {
    algorithm,
    difficulty,
    id,
    randomData,
    basePrefix:
      typeof basePrefix === "string" ? basePrefix.replace(/\/+$/u, "") : "",
  };
}

type NonceSearch = {
  kernel: WebAssembly.Module;
  prefix: string;
  difficulty: number;
};

/**
 * Looks for nonces whose sha256(prefix + nonce) starts with enough zeros.
 * Runs on worker threads, so it uses nothing from outside.
 *
 * Any nonce counts, not only the first. These have the length that puts
 * their last four digits into one 32-bit word of the message. One unit of
 * work fixes the digits before those and tries all 10,000 endings, of which
 * each only changes that word.
 */
function searchNonces(
  { kernel, prefix, difficulty }: NonceSearch,
  { claim, found, crypto }: SearchTools<{ nonce: number; hash: string }>,
) {
  const { exports } = new WebAssembly.Instance(kernel);
  const { memory, compress } = exports as Sha256Kernel;
  const words = new Int32Array(memory.buffer);
  // Places in `words`. Four words make a vector; the last block of the
  // message can be followed by one that only holds padding.
  const [state, result, block, padding] = [0, 32, 64, 128];
  const bytes = 4;
  const mask = difficulty === 0 ? 0 : -1 << (32 - 4 * difficulty);
  const zeros = "0".repeat(difficulty);
  const start = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  // "0000" to "9999" as big-endian words.
  const endings = Int32Array.from({ length: 10_000 }, (_, n) =>
    Buffer.from(String(n).padStart(4, "0")).readInt32BE(),
  );
  const prefixLength = Buffer.byteLength(prefix);

  for (;;) {
    let digits = 4 - (prefixLength % 4);
    let unit = claim();
    while (unit >= 9 * 10 ** (digits - 1)) {
      unit -= 9 * 10 ** (digits - 1);
      digits += 4;
    }
    const leading = 10 ** (digits - 1) + unit;

    const length = prefixLength + digits + 4;
    const message = Buffer.alloc(Math.ceil((length + 9) / 64) * 64);
    message.write(`${prefix}${leading}`);
    message[length] = 0x80;
    message.writeUInt32BE(length * 8, message.length - 4);
    const loadBlock = (offset: number, target: number) => {
      for (let i = 0; i < 16; i++) {
        const word = message.readInt32BE(offset + i * 4);
        words.fill(word, target + i * 4, target + i * 4 + 4);
      }
    };

    start.forEach((word, i) => {
      words.fill(word, state + i * 4, state + i * 4 + 4);
    });
    const ending = length - 4;
    const last = ending - (ending % 64);
    for (let offset = 0; offset < last; offset += 64) {
      loadBlock(offset, block);
      compress(state * bytes, block * bytes, state * bytes);
    }
    loadBlock(last, block);
    const padded = message.length > last + 64;
    if (padded) loadBlock(last + 64, padding);
    // Byte 4 of the block is word 1, whose vector is 4 words in.
    const changing = block + (ending % 64);

    for (let n = 0; n < 10_000; n += 4) {
      for (let lane = 0; lane < 4; lane++) {
        words[changing + lane] = endings[n + lane];
      }
      compress(state * bytes, block * bytes, result * bytes);
      if (padded) compress(result * bytes, padding * bytes, result * bytes);

      for (let lane = 0; lane < 4; lane++) {
        if ((words[result + lane] & mask) !== 0) continue;
        const nonce = leading * 10_000 + n + lane;
        const hash = crypto.hash("sha256", `${prefix}${nonce}`);
        if (hash.startsWith(zeros)) {
          found({ nonce, hash });
          return;
        }
      }
    }
  }
}

/** Throws CheckError when the challenge is too hard. */
export async function solveAnubisChallenge({
  difficulty,
  randomData,
}: AnubisChallenge): Promise<AnubisSolution> {
  if (difficulty > MAX_DIFFICULTY) {
    throw new CheckError(
      `difficulty ${difficulty} is above the cap of ${MAX_DIFFICULTY}`,
    );
  }

  const started = performance.now();
  const [solution] = await solveOnThreads(searchNonces, {
    kernel: sha256Kernel(),
    prefix: randomData,
    difficulty,
  });

  if (!solution) {
    throw new CheckError("no solution in time");
  }

  return {
    ...solution,
    elapsedMs: Math.round(performance.now() - started),
  };
}

/**
 * Builds the pass-challenge request. Send it through the same cookie jar
 * that received the challenge. The server answers with its pass cookie and a
 * redirect to the challenged page, which is not followed: the caller repeats
 * its own request anyway.
 *
 * The page controls `basePrefix`, so the request must be checked: it has to
 * go to the challenged page's own origin under the Anubis pass path.
 * Anything else throws CheckError instead of sending the solution (and the
 * jar's cookies) elsewhere.
 */
export function submitAnubisSolution(
  challenge: AnubisChallenge,
  solution: AnubisSolution,
  pageUrl: string,
): EngineHttpRequest {
  const page = new URL(pageUrl);

  // A path prefix only: "", "/anubis", "/a/b". No scheme, host ("//x"),
  // backslashes, dot segments, query or fragment.
  if (
    !/^(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)*$/u.test(challenge.basePrefix) ||
    /(?:^|\/)\.{1,2}(?:\/|$)/u.test(challenge.basePrefix)
  ) {
    throw new CheckError("refusing the page's base prefix");
  }

  const url = new URL(
    `${challenge.basePrefix}${ANUBIS_PASS_PATH}`,
    page.origin,
  );

  if (url.origin !== page.origin || !url.pathname.endsWith(ANUBIS_PASS_PATH)) {
    throw new CheckError("refusing to submit to another site");
  }

  if (challenge.id) {
    url.searchParams.set("id", challenge.id);
  }

  url.searchParams.set("response", solution.hash);
  url.searchParams.set("nonce", String(solution.nonce));
  url.searchParams.set("redir", page.href);
  url.searchParams.set("elapsedTime", String(Math.max(1, solution.elapsedMs)));

  return {
    url: url.href,
    method: "GET",
    headers: { referer: page.href },
    keepRedirect: true,
  };
}

/**
 * Parses, solves and submits the challenge in `challenged`. Throws CheckError
 * unless Anubis accepted the solution; its pass cookie is then in the jar.
 * Exactly one attempt; never loops.
 */
export async function passAnubisChallenge(
  challenged: EngineHttpResponse,
  fetchPage: (request: EngineHttpRequest) => Promise<EngineHttpResponse>,
): Promise<AnubisSolution> {
  const challenge = parseAnubisChallenge(challenged.body);

  if (!challenge) {
    throw new CheckError("no proof-of-work challenge on the page");
  }

  // Check where the solution would go before spending any work on it.
  submitAnubisSolution(
    challenge,
    { nonce: 0, hash: "", elapsedMs: 0 },
    challenged.url,
  );

  const solution = await solveAnubisChallenge(challenge);
  const { status } = await fetchPage(
    submitAnubisSolution(challenge, solution, challenged.url),
  );

  // Only an accepted solution is redirected.
  if (status < 300 || status >= 400) {
    throw new CheckError(`solution rejected (HTTP ${status})`);
  }

  return solution;
}
