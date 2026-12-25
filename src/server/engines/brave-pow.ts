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
// - One pass at a time is sent as a cookie. When Brave asks again, the next
//   pass takes over, and only without any left is a new page solved.

import {
  type Argon2Parameters,
  argon2,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import type { EngineHttpRequest, EngineHttpResponse } from "./types.ts";

export const BRAVE_ORIGIN = "https://search.brave.com";

const PASS_COOKIE = "__Secure-token#brave-search-captcha";
const PASS_MESSAGE = "brave-search-captcha";
const MAX_PASSES = 100;
const SOLVE_WORKERS = 3;
// A page takes well under a second; the engine's whole budget is 5 s.
const SOLVE_TIMEOUT_MS = 2_500;
// Expected hashes times memory (KiB) times iterations. Pages seen so far need
// 1.6 million; one that asks for far more is refused, not obeyed.
const MAX_WORK = 16_000_000;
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

type Pass = { keyId: string; value: string };

/** One per process: passes are valid on every tab. */
export type BravePasses = {
  active?: Pass;
  spare: Pass[];
  inflight?: Promise<boolean>;
  nextSolveAt: number;
};

export function createBravePasses(): BravePasses {
  return { spare: [], nextSolveAt: 0 };
}

/** The cookie of the pass in use. */
export function bravePassCookie(passes: BravePasses): Record<string, string> {
  return passes.active ? { [PASS_COOKIE]: passes.active.value } : {};
}

const HEX_TOKEN = "[\\da-f]{16,128}";
const CHALLENGE = new RegExp(
  `challengeSet:\\{set_token:"(${HEX_TOKEN})",` +
    `tokens:\\[("${HEX_TOKEN}"(?:,"${HEX_TOKEN}"){0,499})\\],` +
    "zero_count:(\\d),hash_function_params:\\{iterations:(\\d{1,2})," +
    "memory_size:(\\d{1,5}),hash_length:(\\d{1,2}),parallelism:(\\d)\\}," +
    "solution_limit:(\\d{1,6})\\}",
  "u",
);

/**
 * Reads the puzzle from a /captcha page. Undefined when the page has none or
 * asks for more work than an ordinary one.
 */
export function parseBraveChallenge(body: string): BraveChallenge | undefined {
  const match = CHALLENGE.exec(body);
  if (!match) return undefined;
  const [, setToken, list, ...rest] = match;
  const [
    zeroCount,
    iterations,
    memorySize,
    hashLength,
    parallelism,
    solutionLimit,
  ] = rest.map(Number);
  const tokens = list.split(",").map((token) => token.slice(1, -1));
  const work = tokens.length * 16 ** zeroCount * iterations * memorySize;

  return work > 0 && work <= MAX_WORK && hashLength >= 4 && parallelism > 0
    ? {
        setToken,
        tokens,
        zeroCount,
        iterations,
        memorySize,
        hashLength,
        parallelism,
        solutionLimit,
      }
    : undefined;
}

function hashArgon2id(parameters: Argon2Parameters) {
  return new Promise<Buffer>((resolve, reject) => {
    argon2("argon2id", parameters, (error, hash) =>
      error ? reject(error) : resolve(hash),
    );
  });
}

/**
 * A salt per token whose hash starts with enough zeros. The hashes run on
 * Node's thread pool. Undefined when one is not found in time.
 */
export async function solveBraveChallenge(challenge: BraveChallenge) {
  const deadline = performance.now() + SOLVE_TIMEOUT_MS;
  const prefix = "0".repeat(challenge.zeroCount);
  const pending = challenge.tokens.values();
  const solutions: Record<string, string> = {};
  let failed = false;

  const findSalt = async (token: string) => {
    for (let attempt = 0; attempt < challenge.solutionLimit; attempt += 1) {
      if (failed || performance.now() > deadline) return undefined;
      // Both are hashed as the text they are sent as.
      const salt = randomBytes(16).toString("hex");
      const hash = await hashArgon2id({
        message: token,
        nonce: salt,
        parallelism: challenge.parallelism,
        tagLength: challenge.hashLength,
        memory: challenge.memorySize,
        passes: challenge.iterations,
      });
      if (hash.toString("hex").startsWith(prefix)) return salt;
    }
  };

  await Promise.all(
    Array.from({ length: SOLVE_WORKERS }, async () => {
      for (const token of pending) {
        const salt = await findSalt(token);
        if (salt === undefined) {
          failed = true;
          return;
        }
        solutions[token] = salt;
      }
    }),
  );
  return failed ? undefined : solutions;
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

const JSON_HEADERS = {
  accept: "application/json",
  referer: `${BRAVE_ORIGIN}/captcha`,
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
};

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
async function fetchSigningKey(fetchPage: FetchPage) {
  const { keys, tokens_per_challenge: count } = parseJson(
    await fetchPage({
      url: `${BRAVE_ORIGIN}/api/tokens/keys`,
      method: "GET",
      headers: JSON_HEADERS,
    }),
  );
  const now = new Date().toISOString();
  const id = (Array.isArray(keys) ? keys : [])
    .map((key: { key_id?: unknown } | null) => key?.key_id)
    .filter((key): key is string => typeof key === "string" && key <= now)
    .sort()
    .at(-1);
  const passes = Math.min(Number(count ?? 30), MAX_PASSES);
  return id && passes >= 1 ? { id, passes: Math.trunc(passes) } : undefined;
}

async function earnPasses(
  challenge: BraveChallenge,
  fetchPage: FetchPage,
): Promise<Pass[]> {
  const started = performance.now();
  const [key, solutions] = await Promise.all([
    fetchSigningKey(fetchPage),
    solveBraveChallenge(challenge),
  ]);
  if (!key || !solutions) return [];
  const takenTime = Math.round(performance.now() - started);
  const requested = Array.from({ length: key.passes }, () => blindPass());
  const { signed_tokens: signed } = parseJson(
    await fetchPage({
      url: `${BRAVE_ORIGIN}/api/captcha/pow?brave=0`,
      method: "POST",
      headers: { ...JSON_HEADERS, origin: BRAVE_ORIGIN },
      json: {
        set_token: challenge.setToken,
        solutions,
        taken_time: takenTime,
        blinded_messages: requested.map(({ blinded }) => blinded),
        key_id: key.id,
      },
    }),
  );
  if (!Array.isArray(signed) || signed.length !== requested.length) return [];

  return requested.map(({ preimage, blind }, index) => ({
    keyId: key.id,
    value: passValue(
      key.id,
      preimage,
      unblindPass(blind, String(signed[index])),
    ),
  }));
}

/** A pass is valid on the day of its key and the next, in UTC. */
function isCurrent(pass: Pass) {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  return pass.keyId.slice(0, 10) >= yesterday.slice(0, 10);
}

/**
 * Gets a pass for a request that Brave answered with its /captcha page.
 * Resolves to true when the request is worth repeating with the pass.
 */
export async function clearBraveChallenge(
  response: EngineHttpResponse,
  request: EngineHttpRequest,
  passes: BravePasses,
  fetchPage: FetchPage,
): Promise<boolean> {
  if (passes.inflight) return passes.inflight;

  // Sent before another request got the current pass.
  const used = request.cookies?.[PASS_COOKIE];
  if (passes.active && passes.active.value !== used) return true;

  passes.spare = passes.spare.filter(isCurrent);
  passes.active = passes.spare.shift();
  if (passes.active) return true;

  const challenge = parseBraveChallenge(response.body);
  if (!challenge || Date.now() < passes.nextSolveAt) return false;
  passes.nextSolveAt = Date.now() + SOLVE_INTERVAL_MS;
  passes.inflight = earnPasses(challenge, fetchPage)
    .then((earned) => {
      passes.spare = earned;
      passes.active = passes.spare.shift();
      return passes.active !== undefined;
    })
    .finally(() => {
      passes.inflight = undefined;
    });
  return passes.inflight;
}
