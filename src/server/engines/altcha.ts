// Solver for ALTCHA proof-of-work challenges (altcha.org), used only where
// the project owner approved clearing an automated challenge (Mojeek). It is
// pure computation: no browser environment is faked and nothing here can
// solve a human CAPTCHA.
//
// Two protocol generations exist:
// - v1: find `number` with hash(salt + number) == challenge (hex). The
//   verify payload is base64 JSON {algorithm, challenge, number, salt,
//   signature, took}.
// - v2: find `counter` so that deriveKey(nonce + uint32be(counter), salt)
//   starts with `keyPrefix`. The verify payload is base64 JSON
//   {challenge: {parameters, signature}, solution: {counter, derivedKey,
//   time}}.
//
// Solving never blocks the event loop: key derivations that Node can run on
// the libuv thread pool (PBKDF2, scrypt) are awaited there, plain hashes are
// computed in short slices with a setImmediate yield between slices.

import {
  type BinaryLike,
  createHash,
  pbkdf2,
  type ScryptOptions,
  scrypt,
} from "node:crypto";

import { elementAttr, parseHtml, queryOne } from "./html.ts";

export type AltchaChallengeV1 = {
  version: 1;
  /** "SHA-1", "SHA-256" or "SHA-512". */
  algorithm: string;
  /** Hex digest the solver must reproduce. */
  challenge: string;
  salt: string;
  signature?: string;
  /** Upper bound for `number` announced by the server, if any. */
  maxNumber?: number;
};

export type AltchaV2Parameters = {
  /** "PBKDF2/SHA-256", "SHA-256", "SCRYPT", ... */
  algorithm: string;
  nonce: string;
  salt: string;
  cost: number;
  keyLength: number;
  keyPrefix: string;
  memoryCost?: number;
  parallelism?: number;
  /** Unix seconds. */
  expiresAt?: number;
};

export type AltchaChallengeV2 = {
  version: 2;
  parameters: AltchaV2Parameters;
  signature?: string;
  /**
   * The challenge exactly as the server sent it. It is echoed back in the
   * verify payload so that every field the server signed stays intact.
   */
  raw: Record<string, unknown>;
};

export type AltchaChallenge = AltchaChallengeV1 | AltchaChallengeV2;

export type AltchaSolution = {
  /** `number` (v1) or `counter` (v2). */
  number: number;
  /** Hex derived key (v2 only). */
  derivedKey?: string;
  /** Wall time of the solve in milliseconds. */
  tookMs: number;
};

export type SolveAltchaOptions = {
  signal?: AbortSignal;
  /** Highest number/counter to try; the search gives up after it. */
  maxNumber?: number;
  /** Parallel key derivations on the thread pool (PBKDF2, scrypt). */
  concurrency?: number;
  /** Longest synchronous hashing slice before yielding, in ms. */
  sliceMs?: number;
};

export class AltchaError extends Error {
  constructor(message: string) {
    super(`ALTCHA: ${message}`);
    this.name = "AltchaError";
  }
}

const DEFAULT_V1_MAX_NUMBER = 1_000_000;
const DEFAULT_V2_MAX_NUMBER = 100_000;
const DEFAULT_CONCURRENCY = 2;
const DEFAULT_SLICE_MS = 8;
const HEX = /^[0-9a-f]*$/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function readNumber(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function readHex(record: Record<string, unknown>, key: string) {
  const value = readString(record, key);

  if (value === undefined || !HEX.test(value)) {
    throw new AltchaError(`challenge field "${key}" is missing or not hex`);
  }

  return value.toLowerCase();
}

/**
 * Validates a challenge as returned by an ALTCHA challenge endpoint (the
 * parsed JSON body). Throws AltchaError when it is neither v1 nor v2.
 */
export function parseAltchaChallenge(input: unknown): AltchaChallenge {
  const data = typeof input === "string" ? safeJson(input) : input;

  if (!isRecord(data)) {
    throw new AltchaError("challenge is not a JSON object");
  }

  if (isRecord(data.parameters)) {
    const raw = data.parameters;
    const algorithm = readString(raw, "algorithm");
    const cost = readNumber(raw, "cost");
    const keyLength = readNumber(raw, "keyLength") ?? 32;

    if (!algorithm || cost === undefined || cost < 1) {
      throw new AltchaError("v2 challenge needs an algorithm and a cost");
    }

    const parameters: AltchaV2Parameters = {
      algorithm,
      nonce: readHex(raw, "nonce"),
      salt: readHex(raw, "salt"),
      cost,
      keyLength,
      keyPrefix: readHex(raw, "keyPrefix"),
    };
    const memoryCost = readNumber(raw, "memoryCost");
    const parallelism = readNumber(raw, "parallelism");
    const expiresAt = readNumber(raw, "expiresAt");

    if (memoryCost !== undefined) parameters.memoryCost = memoryCost;
    if (parallelism !== undefined) parameters.parallelism = parallelism;
    if (expiresAt !== undefined) parameters.expiresAt = expiresAt;

    return {
      version: 2,
      parameters,
      signature: readString(data, "signature"),
      raw: data,
    };
  }

  const algorithm = readString(data, "algorithm");
  const salt = readString(data, "salt");

  if (!algorithm || salt === undefined) {
    throw new AltchaError("v1 challenge needs an algorithm and a salt");
  }

  return {
    version: 1,
    algorithm,
    challenge: readHex(data, "challenge"),
    salt,
    signature: readString(data, "signature"),
    maxNumber: readNumber(data, "maxnumber") ?? readNumber(data, "maxNumber"),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new AltchaError("challenge is not valid JSON");
  }
}

/**
 * Where an `<altcha-widget>` in a page gets its challenge from: an inline
 * JSON challenge or a URL (resolved against `baseUrl`). Undefined when the
 * page has no widget or the widget names no source (some sites inject the
 * widget from JavaScript; those need a known endpoint).
 */
export function findAltchaChallengeSource(
  html: string,
  baseUrl: string,
): { url: string } | { challenge: AltchaChallenge } | undefined {
  if (!/altcha-widget/iu.test(html)) {
    return undefined;
  }

  const widget = queryOne(parseHtml(html), "altcha-widget");

  if (!widget) {
    return undefined;
  }

  const json = elementAttr(widget, "challengejson");

  if (json) {
    return { challenge: parseAltchaChallenge(json) };
  }

  // v1 widgets use `challengeurl`; v2 widgets take a URL or inline JSON in
  // `challenge`.
  const source =
    elementAttr(widget, "challengeurl") ?? elementAttr(widget, "challenge");

  if (!source) {
    return undefined;
  }

  if (source.trimStart().startsWith("{")) {
    return { challenge: parseAltchaChallenge(source) };
  }

  try {
    return { url: new URL(source, baseUrl).href };
  } catch {
    return undefined;
  }
}

type SyncDerive = (password: Buffer) => Buffer;
type AsyncDerive = (password: Buffer) => Promise<Buffer>;

function shaDigest(name: string) {
  switch (name.toUpperCase()) {
    case "SHA-1":
      return "sha1";
    case "SHA-256":
      return "sha256";
    case "SHA-384":
      return "sha384";
    case "SHA-512":
      return "sha512";
    default:
      return undefined;
  }
}

function v2Deriver(
  parameters: AltchaV2Parameters,
): { sync: SyncDerive } | { async: AsyncDerive } {
  const salt = Buffer.from(parameters.salt, "hex");
  const { algorithm, cost, keyLength } = parameters;
  const upper = algorithm.toUpperCase();

  if (upper.startsWith("PBKDF2/")) {
    const digest = shaDigest(upper.slice("PBKDF2/".length));

    if (!digest) {
      throw new AltchaError(`unsupported algorithm ${algorithm}`);
    }

    return {
      async: (password) =>
        new Promise((resolve, reject) => {
          pbkdf2(password, salt, cost, keyLength, digest, (error, key) =>
            error ? reject(error) : resolve(key),
          );
        }),
    };
  }

  if (upper === "SCRYPT") {
    const options: ScryptOptions = {
      cost,
      blockSize: parameters.memoryCost ?? 8,
      parallelization: parameters.parallelism ?? 1,
      maxmem: 2 * 128 * cost * (parameters.memoryCost ?? 8) + 1024 * 1024,
    };

    return {
      async: (password) =>
        new Promise((resolve, reject) => {
          scrypt(
            password as BinaryLike,
            salt,
            keyLength,
            options,
            (error, key) => (error ? reject(error) : resolve(key)),
          );
        }),
    };
  }

  const digest = shaDigest(upper);

  if (!digest) {
    throw new AltchaError(`unsupported algorithm ${algorithm}`);
  }

  // Iterated hash: the first round hashes salt + password, every further
  // round hashes the previous digest.
  return {
    sync: (password) => {
      let key = createHash(digest).update(salt).update(password).digest();

      for (let round = 1; round < cost; round++) {
        key = createHash(digest).update(key).digest();
      }

      return key.subarray(0, keyLength);
    },
  };
}

function keyMatcher(keyPrefix: string) {
  if (keyPrefix.length % 2 === 0) {
    const prefix = Buffer.from(keyPrefix, "hex");
    return (key: Buffer) =>
      key.length >= prefix.length &&
      key.subarray(0, prefix.length).equals(prefix);
  }

  return (key: Buffer) => key.toString("hex").startsWith(keyPrefix);
}

function yieldToEventLoop() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

/**
 * Runs `attempt(n)` for n = 0..maxNumber in short synchronous slices and
 * returns the first n it accepts, or undefined when the range is exhausted.
 */
async function searchSliced(
  maxNumber: number,
  attempt: (n: number) => boolean,
  options: SolveAltchaOptions,
) {
  const sliceMs = options.sliceMs ?? DEFAULT_SLICE_MS;
  let n = 0;

  while (n <= maxNumber) {
    options.signal?.throwIfAborted();
    const sliceEnd = performance.now() + sliceMs;

    do {
      if (attempt(n)) {
        return n;
      }
      n++;
      // Checking the clock every 16 attempts keeps its cost negligible.
    } while (
      n <= maxNumber &&
      ((n & 15) !== 0 || performance.now() < sliceEnd)
    );

    await yieldToEventLoop();
  }

  return undefined;
}

/**
 * Searches n = 0..maxNumber with up to `concurrency` derivations in flight.
 * Every candidate is a separate thread-pool job, so the event loop stays
 * free throughout.
 */
async function searchParallel(
  maxNumber: number,
  attempt: (n: number) => Promise<boolean>,
  options: SolveAltchaOptions,
) {
  const concurrency = Math.max(
    1,
    Math.trunc(options.concurrency ?? DEFAULT_CONCURRENCY),
  );
  let next = 0;
  let found: number | undefined;

  const worker = async () => {
    while (found === undefined && next <= maxNumber) {
      options.signal?.throwIfAborted();
      const n = next++;

      if ((await attempt(n)) && (found === undefined || n < found)) {
        found = n;
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));
  options.signal?.throwIfAborted();
  return found;
}

/**
 * Finds the number (v1) or counter (v2) that solves a challenge. Resolves to
 * null when nothing up to `maxNumber` works and rejects with the signal's
 * reason when aborted.
 */
export async function solveAltcha(
  challenge: AltchaChallenge,
  options: SolveAltchaOptions = {},
): Promise<AltchaSolution | null> {
  const started = performance.now();
  options.signal?.throwIfAborted();

  if (challenge.version === 1) {
    const digest = shaDigest(challenge.algorithm);

    if (!digest) {
      throw new AltchaError(`unsupported algorithm ${challenge.algorithm}`);
    }

    const maxNumber = Math.min(
      options.maxNumber ?? Number.POSITIVE_INFINITY,
      challenge.maxNumber ?? DEFAULT_V1_MAX_NUMBER,
    );
    const target = challenge.challenge;
    const number = await searchSliced(
      maxNumber,
      (n) =>
        createHash(digest).update(`${challenge.salt}${n}`).digest("hex") ===
        target,
      options,
    );

    return number === undefined
      ? null
      : { number, tookMs: Math.round(performance.now() - started) };
  }

  const { parameters } = challenge;
  const maxNumber = Math.min(
    options.maxNumber ?? DEFAULT_V2_MAX_NUMBER,
    0xffff_ffff,
  );
  const nonce = Buffer.from(parameters.nonce, "hex");
  const password = (n: number) => {
    const buffer = Buffer.allocUnsafe(nonce.length + 4);
    nonce.copy(buffer);
    buffer.writeUInt32BE(n, nonce.length);
    return buffer;
  };
  const matches = keyMatcher(parameters.keyPrefix);
  const deriver = v2Deriver(parameters);
  let derivedKey: Buffer | undefined;
  let counter: number | undefined;

  if ("sync" in deriver) {
    counter = await searchSliced(
      maxNumber,
      (n) => {
        const key = deriver.sync(password(n));
        if (!matches(key)) return false;
        derivedKey = key;
        return true;
      },
      options,
    );
  } else {
    const keys = new Map<number, Buffer>();
    counter = await searchParallel(
      maxNumber,
      async (n) => {
        const key = await deriver.async(password(n));
        if (!matches(key)) return false;
        keys.set(n, key);
        return true;
      },
      options,
    );
    derivedKey = counter === undefined ? undefined : keys.get(counter);
  }

  if (counter === undefined || !derivedKey) {
    return null;
  }

  return {
    number: counter,
    derivedKey: derivedKey.toString("hex"),
    tookMs: Math.round(performance.now() - started),
  };
}

/**
 * The base64 payload a verify endpoint (or the widget's hidden `altcha`
 * form field) expects for a solved challenge.
 */
export function encodeAltchaPayload(
  challenge: AltchaChallenge,
  solution: AltchaSolution,
): string {
  const payload =
    challenge.version === 1
      ? {
          algorithm: challenge.algorithm,
          challenge: challenge.challenge,
          number: solution.number,
          salt: challenge.salt,
          signature: challenge.signature,
          took: solution.tookMs,
        }
      : {
          challenge: {
            parameters: challenge.raw.parameters,
            signature: challenge.signature,
          },
          solution: {
            counter: solution.number,
            derivedKey: solution.derivedKey,
            time: solution.tookMs,
          },
        };

  return Buffer.from(JSON.stringify(payload)).toString("base64");
}
