// Clears Brave's automated check ("/help/pow-captcha"), which the project
// owner approved. It is pure computation: the client finds salts whose
// Argon2id hashes start with zeros, and no browser or human is imitated.
// Brave's other check, the slider under /captcha/slider, is made for humans
// and is never touched.
//
// - The /captcha page lists about 100 tokens in its SvelteKit data.
// - The solutions go to /api/captcha/pow together with blinded tokens, which
//   Brave signs. That makes about 30 anonymous passes, valid for the day of
//   their key and the next (github.com/brave-intl/challenge-bypass-ristretto).
// - One pass at a time is sent as a cookie. Brave deletes the cookie once it
//   used the pass up, which it does for one web search. The next pass then
//   takes over, and only without any left is a new page solved.

import { createHash, createHmac, randomBytes } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import { SCRIPT_REQUEST_HEADERS } from "./http.ts";
import {
  CheckError,
  type SearchTools,
  solveOnThreads,
} from "./solver-threads.ts";
import type { EngineHttpRequest, EngineHttpResponse } from "./types.ts";

export const BRAVE_ORIGIN = "https://search.brave.com";

const PASS_COOKIE = "__Secure-token#brave-search-captcha";
const PASS_MESSAGE = "brave-search-captcha";
const MAX_PASSES = 100;
const MAX_TOKENS = 500;
// Expected hashes times memory (KiB) times iterations. Pages seen so far need
// 1.6 million; one that asks for far more is refused, not obeyed.
const MAX_WORK = 16_000_000;
/** In KiB, for one hash. Pages seen so far need 512. */
const MAX_MEMORY = 65_536;
// One set of passes lasts for many searches. Needing another so soon means
// that they do not help, so the engine is suspended instead.
const SOLVE_INTERVAL_MS = 5 * 60_000;

type FetchPage = (request: EngineHttpRequest) => Promise<EngineHttpResponse>;

export type BraveChallenge = {
  setToken: string;
  tokens: string[];
  zeroCount: number;
  iterations: number;
  memorySize: number;
  hashLength: number;
  parallelism: number;
  solutionLimit: number;
};

/** A pass that Brave signed; `passValue` makes the value it is sent as. */
type SignedPass = {
  keyId: string;
  preimage: Uint8Array;
  blind: bigint;
  signed: string;
};

/** One per process: passes are valid on every tab. */
export type BravePasses = {
  /** The value of the pass in use. */
  active?: string;
  spare: SignedPass[];
  inflight?: Promise<boolean>;
  nextSolveAt: number;
};

export function createBravePasses(): BravePasses {
  return { spare: [], nextSolveAt: 0 };
}

/** The cookie of the pass in use. */
export function bravePassCookie(passes: BravePasses): Record<string, string> {
  return passes.active ? { [PASS_COOKIE]: passes.active } : {};
}

/**
 * Reads the puzzle from a /captcha page, whatever the order of its fields.
 * Undefined when the page has none or asks for more work than an ordinary
 * one.
 */
export function parseBraveChallenge(body: string): BraveChallenge | undefined {
  const start = body.indexOf("challengeSet:{");
  if (start < 0) return undefined;
  const set = body.slice(start, start + 100_000);
  const number = (name: string) =>
    Number(new RegExp(`\\b${name}:(\\d{1,6})[,}]`, "u").exec(set)?.[1]);
  const list = /\btokens:\[([^\]]*)\]/u.exec(set)?.[1] ?? "";
  const challenge = {
    setToken: /\bset_token:"([\da-f]{16,128})"/u.exec(set)?.[1] ?? "",
    tokens: list.split(",").map((token) => token.slice(1, -1)),
    zeroCount: number("zero_count"),
    iterations: number("iterations"),
    memorySize: number("memory_size"),
    hashLength: number("hash_length"),
    parallelism: number("parallelism"),
    solutionLimit: number("solution_limit"),
  };
  const { tokens, zeroCount, iterations, memorySize } = challenge;
  const work = tokens.length * 16 ** zeroCount * iterations * memorySize;

  return challenge.setToken &&
    tokens.length <= MAX_TOKENS &&
    tokens.every((token) => /^[\da-f]{16,128}$/u.test(token)) &&
    work > 0 &&
    work <= MAX_WORK &&
    memorySize <= MAX_MEMORY &&
    challenge.hashLength >= 4 &&
    challenge.hashLength <= 64 &&
    challenge.parallelism > 0 &&
    challenge.parallelism <= 9 &&
    challenge.solutionLimit > 0
    ? challenge
    : undefined;
}

/**
 * Finds a salt per token whose hash starts with enough zeros. Runs on worker
 * threads, so it uses nothing from outside.
 */
function searchSalts(
  challenge: BraveChallenge,
  { claim, found, crypto }: SearchTools<[token: string, salt: string]>,
) {
  const zeros = "0".repeat(challenge.zeroCount);
  const findSalt = (token: string) => {
    for (let attempt = 0; attempt < challenge.solutionLimit; attempt += 1) {
      // Both are hashed as the text they are sent as.
      const salt = crypto.randomBytes(16).toString("hex");
      const hash = crypto.argon2Sync("argon2id", {
        message: token,
        nonce: salt,
        parallelism: challenge.parallelism,
        tagLength: challenge.hashLength,
        memory: challenge.memorySize,
        passes: challenge.iterations,
      });
      if (hash.toString("hex").startsWith(zeros)) return salt;
    }
  };

  for (;;) {
    const token = challenge.tokens[claim()];
    const salt = token && findSalt(token);
    if (!salt) return;
    found([token, salt]);
  }
}

/** A salt for every token. Throws CheckError when one is missing. */
export async function solveBraveChallenge(
  challenge: BraveChallenge,
): Promise<Record<string, string>> {
  const { length } = challenge.tokens;
  const solutions = await solveOnThreads(searchSalts, challenge, length);
  if (solutions.length < length) {
    throw new CheckError("no solution in time");
  }
  return Object.fromEntries(solutions);
}

const { Point } = ristretto255;

/** A pass before Brave signed it. `blind` hides which one it is signing. */
export function blindPass(
  preimage: Uint8Array = randomBytes(64),
  blind = BigInt(`0x${randomBytes(48).toString("hex")}`) % Point.Fn.ORDER,
) {
  const blinded = ristretto255_hasher.deriveToCurve?.(preimage).multiply(blind);
  if (!blinded) throw new Error("ristretto255 cannot map bytes to a point");

  return {
    preimage,
    blind,
    blinded: Buffer.from(blinded.toBytes()).toString("base64"),
  };
}

/**
 * Removes the blinding from Brave's signature. Brave's proof that every pass
 * was signed with the same key is not checked: it protects a user's
 * anonymity, and Brave sees this server's address either way.
 */
export function unblindPass(blind: bigint, signed: string) {
  return Point.fromBytes(Buffer.from(signed, "base64"))
    .multiply(Point.Fn.inv(blind))
    .toBytes();
}

export function passValue(
  keyId: string,
  preimage: Uint8Array,
  point: Uint8Array,
) {
  const key = createHash("sha512")
    .update("hash_derive_key")
    .update(preimage)
    .update(point)
    .digest();
  const signature = createHmac("sha512", key).update(PASS_MESSAGE).digest();
  return [
    keyId,
    Buffer.from(preimage).toString("base64"),
    signature.toString("base64"),
  ].join(",");
}

/** Brave shows its check at the address that was asked for. */
const apiHeaders = (page: string) => ({
  ...SCRIPT_REQUEST_HEADERS,
  accept: "application/json",
  referer: page,
});

function parseJson(response: EngineHttpResponse): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(response.body);
    return response.status === 200 && typeof value === "object" && value
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** The newest signing key that is already valid. Keys are named by day. */
async function fetchSigningKey(page: string, fetchPage: FetchPage) {
  const { keys, tokens_per_challenge: count } = parseJson(
    await fetchPage({
      url: `${BRAVE_ORIGIN}/api/tokens/keys`,
      method: "GET",
      headers: apiHeaders(page),
    }),
  );
  const now = new Date().toISOString();
  const id = (Array.isArray(keys) ? keys : [])
    .map((key: { key_id?: unknown } | null) => key?.key_id)
    .filter((key): key is string => typeof key === "string" && key <= now)
    .sort()
    .at(-1);
  const passes = Math.trunc(Math.min(Number(count ?? 30), MAX_PASSES));
  if (!id || !(passes >= 1)) throw new CheckError("no signing key");
  return { id, passes };
}

/**
 * Fetches the signing key and blinds the passes to sign. Each takes 1 to
 * 2 ms, so other work gets its turn in between.
 */
async function preparePasses(page: string, fetchPage: FetchPage) {
  const key = await fetchSigningKey(page, fetchPage);
  const blinded: ReturnType<typeof blindPass>[] = [];
  while (blinded.length < key.passes) {
    blinded.push(blindPass());
    await setImmediate();
  }
  return { keyId: key.id, blinded };
}

async function earnPasses(
  challenge: BraveChallenge,
  page: string,
  fetchPage: FetchPage,
) {
  const started = performance.now();
  const solve = async () => ({
    solutions: await solveBraveChallenge(challenge),
    solveMs: Math.round(performance.now() - started),
  });
  // The threads work on the puzzle while this one prepares the passes.
  const [{ solutions, solveMs }, { keyId, blinded }] = await Promise.all([
    solve(),
    preparePasses(page, fetchPage),
  ]);
  const response = await fetchPage({
    url: `${BRAVE_ORIGIN}/api/captcha/pow?brave=0`,
    method: "POST",
    headers: { ...apiHeaders(page), origin: BRAVE_ORIGIN },
    json: {
      set_token: challenge.setToken,
      solutions,
      taken_time: solveMs,
      blinded_messages: blinded.map((pass) => pass.blinded),
      key_id: keyId,
    },
  });
  const { signed_tokens: signed } = parseJson(response);
  if (!Array.isArray(signed) || signed.length !== blinded.length) {
    throw new CheckError(`solution rejected (HTTP ${response.status})`);
  }

  return {
    solveMs,
    passes: blinded.map(({ preimage, blind }, index) => ({
      keyId,
      preimage,
      blind,
      signed: String(signed[index]),
    })),
  };
}

/** A pass is valid on the day of its key and the next, in UTC. */
function isCurrent(pass: SignedPass) {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  return pass.keyId.slice(0, 10) >= yesterday.slice(0, 10);
}

/**
 * Puts the next spare pass in use; false when there is none. The math that
 * turns a signature into a pass is done here, one pass at a time.
 */
function takeNextPass(passes: BravePasses) {
  passes.active = undefined;
  passes.spare = passes.spare.filter(isCurrent);

  while (!passes.active) {
    const pass = passes.spare.shift();
    if (!pass) return false;
    const { keyId, preimage, blind, signed } = pass;
    try {
      passes.active = passValue(keyId, preimage, unblindPass(blind, signed));
    } catch {
      // Not a signature; the next one may be.
    }
  }
  return true;
}

/**
 * Moves on to the next pass when Brave used up the current one for this
 * response. Sent again, a used pass costs a refused request first.
 */
export function dropSpentPass(
  response: EngineHttpResponse,
  passes: BravePasses,
) {
  const spent = response.headers
    .getSetCookie()
    .some((cookie) => cookie.startsWith(`${PASS_COOKIE}=;`));
  if (!spent) return;
  takeNextPass(passes);
  // The passes help, so the next puzzle may be solved whenever it comes.
  passes.nextSolveAt = 0;
}

/**
 * Gets a pass for a request that Brave answered with its /captcha page.
 * Resolves to true when the request is worth repeating with the pass, and
 * always to false for a page without the puzzle, such as the slider.
 */
export async function clearBraveChallenge(
  response: EngineHttpResponse,
  request: EngineHttpRequest,
  passes: BravePasses,
  fetchPage: FetchPage,
  onCheck?: (outcome: string) => void,
): Promise<boolean> {
  const challenge = parseBraveChallenge(response.body);
  if (!challenge) return false;
  if (passes.inflight) return passes.inflight;

  // Sent before another request got the current pass.
  const used = request.cookies?.[PASS_COOKIE];
  if (passes.active && passes.active !== used) return true;
  if (takeNextPass(passes)) return true;

  if (Date.now() < passes.nextSolveAt) return false;
  passes.nextSolveAt = Date.now() + SOLVE_INTERVAL_MS;
  passes.inflight = earnPasses(challenge, request.url, fetchPage)
    .then(({ passes: earned, solveMs }) => {
      passes.spare = earned;
      if (!takeNextPass(passes)) throw new CheckError("no usable pass");
      onCheck?.(`passed, solved in ${solveMs} ms`);
      return true;
    })
    .catch((error: unknown) => {
      if (!(error instanceof CheckError)) throw error;
      onCheck?.(`failed: ${error.message}`);
      return false;
    })
    .finally(() => {
      passes.inflight = undefined;
    });
  return passes.inflight;
}
