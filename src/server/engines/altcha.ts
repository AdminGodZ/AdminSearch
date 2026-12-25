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
// The challenge decides how much work one attempt costs, so its parameters
// are checked against fixed ceilings before any work starts (see
// readV2Parameters); a server asking for more is refused, not obeyed.

import {
  CheckError,
  type SearchTools,
  solveOnThreads,
} from "./solver-threads.ts";

export type AltchaChallengeV1 = {
  version: 1;
  /** "SHA-1", "SHA-256" or "SHA-512". */
  algorithm: string;
  /** Node's name for the hash. */
  digest: string;
  /** Hex digest the solver must reproduce. */
  challenge: string;
  salt: string;
  signature?: string;
  /** Upper bound for `number`. */
  maxNumber: number;
};

export type AltchaV2Parameters = {
  /** From the algorithm: "PBKDF2/SHA-256", "SCRYPT" or "SHA-256". */
  kind: "pbkdf2" | "scrypt" | "hash";
  /** Node's name for the hash; unused by scrypt. */
  digest: string;
  nonce: string;
  salt: string;
  cost: number;
  keyLength: number;
  keyPrefix: string;
  memoryCost: number;
  parallelism: number;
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

/** ALTCHA's own default when the server names no limit. */
const DEFAULT_V1_MAX_NUMBER = 1_000_000;
const HEX = /^[0-9a-f]*$/iu;

/** Workload ceilings for v2 parameters. Anything above is refused. */
const ALTCHA_LIMITS = {
  /** Iterations of PBKDF2 (Mojeek uses 8000) or of a hash, or scrypt's N. */
  maxCost: 100_000,
  /** scrypt r (block size). */
  scryptMaxBlockSize: 16,
  /** scrypt p (parallelization). */
  scryptMaxParallelism: 4,
  /** Fixed scrypt memory cap in bytes; N * r combinations above it fail. */
  scryptMaxMemory: 65 * 1024 * 1024,
  /** Derived key length in bytes. */
  maxKeyLength: 64,
  /** Hex characters of nonce and salt. */
  maxHexLength: 1024,
} as const;

const DIGESTS: Record<string, string | undefined> = {
  "SHA-1": "sha1",
  "SHA-256": "sha256",
  "SHA-384": "sha384",
  "SHA-512": "sha512",
};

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
    throw new CheckError(`challenge field "${key}" is missing or not hex`);
  }

  return value.toLowerCase();
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new CheckError("challenge is not valid JSON");
  }
}

function isIntegerIn(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** Bytes scrypt allocates (as OpenSSL counts them for its maxmem check). */
function scryptMemory(cost: number, blockSize: number, parallelism: number) {
  return 128 * blockSize * (cost + 2) + 128 * blockSize * parallelism;
}

/**
 * Validates a challenge as returned by an ALTCHA challenge endpoint (the
 * parsed JSON body). Throws CheckError when it is neither v1 nor v2, uses an
 * unknown algorithm or asks for too much work.
 */
export function parseAltchaChallenge(input: unknown): AltchaChallenge {
  const data = typeof input === "string" ? safeJson(input) : input;

  if (!isRecord(data)) {
    throw new CheckError("challenge is not a JSON object");
  }

  if (isRecord(data.parameters)) {
    return {
      version: 2,
      parameters: readV2Parameters(data.parameters),
      signature: readString(data, "signature"),
      raw: data,
    };
  }

  const algorithm = readString(data, "algorithm") ?? "";
  const digest = DIGESTS[algorithm.toUpperCase()];
  const salt = readString(data, "salt");
  const maxNumber =
    readNumber(data, "maxnumber") ??
    readNumber(data, "maxNumber") ??
    DEFAULT_V1_MAX_NUMBER;

  if (!digest || salt === undefined) {
    throw new CheckError("v1 challenge needs a known algorithm and a salt");
  }

  if (!isIntegerIn(maxNumber, 0, Number.MAX_SAFE_INTEGER)) {
    throw new CheckError("v1 maxnumber must be a non-negative integer");
  }

  if (salt.length > ALTCHA_LIMITS.maxHexLength) {
    throw new CheckError("v1 salt is too long");
  }

  return {
    version: 1,
    algorithm,
    digest,
    challenge: readHex(data, "challenge"),
    salt,
    signature: readString(data, "signature"),
    maxNumber,
  };
}

/**
 * Throws CheckError unless the parameters stay within ALTCHA_LIMITS: integer
 * costs and sizes in range, a supported algorithm, and a key prefix that
 * fits the key.
 */
function readV2Parameters(raw: Record<string, unknown>): AltchaV2Parameters {
  const algorithm = (readString(raw, "algorithm") ?? "").toUpperCase();
  const isPbkdf2 = algorithm.startsWith("PBKDF2/");
  const kind = isPbkdf2 ? "pbkdf2" : algorithm === "SCRYPT" ? "scrypt" : "hash";
  const digest =
    kind === "scrypt" ? "" : DIGESTS[algorithm.replace("PBKDF2/", "")];
  const parameters = {
    kind,
    nonce: readHex(raw, "nonce"),
    salt: readHex(raw, "salt"),
    cost: readNumber(raw, "cost") ?? 0,
    keyLength: readNumber(raw, "keyLength") ?? 32,
    keyPrefix: readHex(raw, "keyPrefix"),
    memoryCost: readNumber(raw, "memoryCost") ?? 8,
    parallelism: readNumber(raw, "parallelism") ?? 1,
  } as const;
  const { cost, keyLength, keyPrefix, memoryCost, nonce, parallelism, salt } =
    parameters;

  if (digest === undefined) {
    throw new CheckError("unsupported algorithm");
  }

  if (!isIntegerIn(keyLength, 1, ALTCHA_LIMITS.maxKeyLength)) {
    throw new CheckError("key length out of range");
  }

  if (keyPrefix.length > keyLength * 2) {
    throw new CheckError("key prefix is longer than the derived key");
  }

  if (
    nonce.length > ALTCHA_LIMITS.maxHexLength ||
    salt.length > ALTCHA_LIMITS.maxHexLength
  ) {
    throw new CheckError("nonce or salt is too long");
  }

  if (!isIntegerIn(cost, 1, ALTCHA_LIMITS.maxCost)) {
    throw new CheckError("cost out of range");
  }

  if (
    kind === "scrypt" &&
    // A power of two from 2 on.
    (cost < 2 ||
      (cost & (cost - 1)) !== 0 ||
      !isIntegerIn(memoryCost, 1, ALTCHA_LIMITS.scryptMaxBlockSize) ||
      !isIntegerIn(parallelism, 1, ALTCHA_LIMITS.scryptMaxParallelism) ||
      scryptMemory(cost, memoryCost, parallelism) >
        ALTCHA_LIMITS.scryptMaxMemory)
  ) {
    throw new CheckError("scrypt parameters out of range");
  }

  return { ...parameters, digest };
}

/**
 * Tries numbers from 0 on. Runs on worker threads, so it uses nothing from
 * outside.
 */
function searchNumbers(
  { challenge, scryptMaxMemory }: NumberSearch,
  { claim, found, crypto }: SearchTools<Omit<AltchaSolution, "tookMs">>,
) {
  if (challenge.version === 1) {
    const { digest, salt, maxNumber } = challenge;
    for (let number = claim(); number <= maxNumber; number = claim()) {
      if (crypto.hash(digest, `${salt}${number}`) === challenge.challenge) {
        found({ number });
        return;
      }
    }
    return;
  }

  const { kind, digest, cost, keyLength, keyPrefix, memoryCost, parallelism } =
    challenge.parameters;
  const salt = Buffer.from(challenge.parameters.salt, "hex");
  const nonce = Buffer.from(challenge.parameters.nonce, "hex");
  const password = Buffer.concat([nonce, Buffer.alloc(4)]);
  const deriveKey = () => {
    if (kind === "pbkdf2") {
      return crypto.pbkdf2Sync(password, salt, cost, keyLength, digest);
    }
    if (kind === "scrypt") {
      return crypto.scryptSync(password, salt, keyLength, {
        cost,
        blockSize: memoryCost,
        parallelization: parallelism,
        maxmem: scryptMaxMemory,
      });
    }
    // The first round hashes salt and password, each further one the
    // previous digest.
    let key = crypto.hash(digest, Buffer.concat([salt, password]), "buffer");
    for (let round = 1; round < cost; round += 1) {
      key = crypto.hash(digest, key, "buffer");
    }
    return key.subarray(0, keyLength);
  };

  for (;;) {
    const number = claim();
    password.writeUInt32BE(number, nonce.length);
    const derivedKey = deriveKey().toString("hex");
    if (derivedKey.startsWith(keyPrefix)) {
      found({ number, derivedKey });
      return;
    }
  }
}

type NumberSearch = {
  challenge: AltchaChallengeV1 | Omit<AltchaChallengeV2, "raw">;
  scryptMaxMemory: number;
};

/**
 * Finds the number (v1) or counter (v2) that solves a challenge. Throws
 * CheckError when there is none in range or in time.
 */
export async function solveAltcha(
  challenge: AltchaChallenge,
): Promise<AltchaSolution> {
  const started = performance.now();
  const [solution] = await solveOnThreads(searchNumbers, {
    // Without `raw`: threads only get what was checked.
    challenge:
      challenge.version === 1
        ? challenge
        : { version: 2, parameters: challenge.parameters },
    scryptMaxMemory: ALTCHA_LIMITS.scryptMaxMemory,
  });

  if (!solution) {
    throw new CheckError("no solution in range or in time");
  }

  return { ...solution, tookMs: Math.round(performance.now() - started) };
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
