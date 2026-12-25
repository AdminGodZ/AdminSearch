import assert from "node:assert/strict";
import { createHash, pbkdf2Sync, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  encodeAltchaPayload,
  parseAltchaChallenge,
  solveAltcha,
} from "../src/server/engines/altcha.ts";
import { CheckError } from "../src/server/engines/solver-threads.ts";

// Mojeek's /captcha/challenge response, captured live on 2026-12-12. Its
// solution (counter 227) was found offline once and is pinned here.
const mojeekChallengeJson = readFileSync(
  new URL("./fixtures/engines/mojeek/captcha-challenge.json", import.meta.url),
  "utf8",
);

function password(nonceHex, counter) {
  const nonce = Buffer.from(nonceHex, "hex");
  const buffer = Buffer.alloc(nonce.length + 4);
  nonce.copy(buffer);
  buffer.writeUInt32BE(counter, nonce.length);
  return buffer;
}

function deriveV2(parameters, counter) {
  const salt = Buffer.from(parameters.salt, "hex");
  const secret = password(parameters.nonce, counter);

  if (parameters.algorithm === "PBKDF2/SHA-256") {
    return pbkdf2Sync(
      secret,
      salt,
      parameters.cost,
      parameters.keyLength,
      "sha256",
    );
  }

  if (parameters.algorithm === "SCRYPT") {
    return scryptSync(secret, salt, parameters.keyLength, {
      cost: parameters.cost,
    });
  }

  let key = createHash("sha256").update(salt).update(secret).digest();
  for (let round = 1; round < parameters.cost; round++) {
    key = createHash("sha256").update(key).digest();
  }
  return key.subarray(0, parameters.keyLength);
}

/** Builds a deterministic v2 challenge the way an ALTCHA server does. */
function makeV2Challenge(
  counter,
  { algorithm = "PBKDF2/SHA-256", cost = 50 } = {},
) {
  const parameters = {
    algorithm,
    cost,
    keyLength: 32,
    keyPrefix: "",
    nonce: "00112233445566778899aabbccddeeff",
    salt: "ffeeddccbbaa99887766554433221100",
    expiresAt: 4_102_444_800,
  };
  parameters.keyPrefix = deriveV2(parameters, counter)
    .subarray(0, 16)
    .toString("hex");
  return { parameters, signature: "sig-v2" };
}

function makeV1Challenge(number, salt = "s4lt?expires=4102444800&") {
  return {
    algorithm: "SHA-256",
    challenge: createHash("sha256").update(`${salt}${number}`).digest("hex"),
    maxnumber: 50_000,
    salt,
    signature: "sig-v1",
  };
}

/** Server-side check of a v2 payload, as an ALTCHA verifier would do it. */
function verifyV2Payload(payload, original) {
  const decoded = JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
  assert.deepEqual(decoded.challenge, original);
  const key = deriveV2(decoded.challenge.parameters, decoded.solution.counter);
  assert.equal(decoded.solution.derivedKey, key.toString("hex"));
  assert.ok(
    decoded.solution.derivedKey.startsWith(
      decoded.challenge.parameters.keyPrefix,
    ),
  );
  assert.equal(typeof decoded.solution.time, "number");
  return decoded;
}

test("altcha parses Mojeek's real v2 challenge", () => {
  const challenge = parseAltchaChallenge(JSON.parse(mojeekChallengeJson));

  assert.equal(challenge.version, 2);
  assert.equal(challenge.parameters.kind, "pbkdf2");
  assert.equal(challenge.parameters.digest, "sha256");
  assert.equal(challenge.parameters.cost, 8000);
  assert.equal(challenge.parameters.keyLength, 32);
  assert.equal(challenge.parameters.keyPrefix.length, 32);
  assert.equal(
    challenge.signature,
    "21474a73c56b89998502df774c54bda86969a498a199acf8e33d0017b5c9f738",
  );
  // The raw challenge keeps fields the parser does not model (keySignature).
  assert.equal(
    challenge.raw.parameters.keySignature,
    "92212b198ec6e6f8f8b2ff45bb96194f697e60648529c0736c72da7dee1a7521",
  );
  // Also accepts the JSON text.
  assert.deepEqual(parseAltchaChallenge(mojeekChallengeJson), challenge);
});

test("altcha solves Mojeek's real challenge and builds the verify payload", async () => {
  const original = JSON.parse(mojeekChallengeJson);
  const challenge = parseAltchaChallenge(original);
  const solution = await solveAltcha(challenge);

  assert.ok(solution);
  assert.equal(solution.number, 227);
  assert.equal(
    solution.derivedKey,
    "a3c9f24ad2d14a13b8c9cf4a38b101b2bc8e21b2afaf819e6f7c01f1a12f3646",
  );

  const decoded = verifyV2Payload(
    encodeAltchaPayload(challenge, solution),
    original,
  );
  assert.equal(decoded.solution.counter, 227);
});

test("altcha threads do not get unchecked parts of the challenge", async () => {
  // Nested too deeply to be copied to a thread.
  const extra = JSON.parse("[".repeat(4_000) + "]".repeat(4_000));
  const original = { ...makeV2Challenge(5), extra };
  const solution = await solveAltcha(parseAltchaChallenge(original));
  assert.equal(solution.number, 5);
});

test("altcha solves synthetic v2 challenges (PBKDF2, scrypt, iterated SHA)", async () => {
  for (const options of [
    { algorithm: "PBKDF2/SHA-256", cost: 50 },
    { algorithm: "SCRYPT", cost: 16 },
    { algorithm: "SHA-256", cost: 3 },
  ]) {
    for (const counter of [0, 1, 173]) {
      const original = makeV2Challenge(counter, options);
      const challenge = parseAltchaChallenge(original);
      const solution = await solveAltcha(challenge);

      assert.equal(solution?.number, counter, options.algorithm);
      verifyV2Payload(encodeAltchaPayload(challenge, solution), original);
    }
  }
});

test("altcha matches odd-length key prefixes as hex text", async () => {
  const original = makeV2Challenge(42, { cost: 10 });
  original.parameters.keyPrefix = original.parameters.keyPrefix.slice(0, 7);
  const solution = await solveAltcha(parseAltchaChallenge(original));

  assert.ok(solution);
  assert.ok(solution.number <= 42);
  assert.ok(solution.derivedKey.startsWith(original.parameters.keyPrefix));
});

test("altcha solves a v1 challenge and encodes the v1 payload", async () => {
  const original = makeV1Challenge(4321);
  const challenge = parseAltchaChallenge(original);

  assert.equal(challenge.version, 1);
  assert.equal(challenge.maxNumber, 50_000);

  const solution = await solveAltcha(challenge);
  assert.equal(solution?.number, 4321);

  const payload = JSON.parse(
    Buffer.from(encodeAltchaPayload(challenge, solution), "base64").toString(),
  );
  assert.deepEqual(
    { ...payload, took: 0 },
    {
      algorithm: "SHA-256",
      challenge: original.challenge,
      number: 4321,
      salt: original.salt,
      signature: "sig-v1",
      took: 0,
    },
  );
  assert.equal(
    createHash("sha256")
      .update(`${payload.salt}${payload.number}`)
      .digest("hex"),
    payload.challenge,
  );
});

test("altcha gives up at the number cap", async () => {
  const capped = { ...makeV1Challenge(900), maxnumber: 10 };
  await assert.rejects(
    solveAltcha(parseAltchaChallenge(capped)),
    new CheckError("no solution in range or in time"),
  );
});

test("altcha rejects malformed or unsupported challenges", () => {
  for (const input of [
    null,
    "not json",
    [],
    { parameters: { algorithm: "PBKDF2/SHA-256" } },
    { parameters: { ...makeV2Challenge(1).parameters, nonce: "xyz" } },
    { algorithm: "SHA-256", salt: "s" },
    { ...makeV1Challenge(1), algorithm: "MD5" },
    { parameters: { ...makeV2Challenge(1).parameters, algorithm: "ARGON2ID" } },
  ]) {
    assert.throws(() => parseAltchaChallenge(input), CheckError);
  }
});

test("altcha refuses v2 workloads above the ceilings without doing work", () => {
  const base = makeV2Challenge(1).parameters;
  const excessive = [
    { ...base, cost: 100_001 },
    { ...base, cost: 1.5 },
    { ...base, keyLength: 65 },
    { ...base, keyLength: 0 },
    { ...base, keyLength: 4, keyPrefix: "00".repeat(5) },
    { ...base, algorithm: "SHA-256", cost: 10_000_000 },
    { ...base, algorithm: "SCRYPT", cost: 2 ** 17 },
    { ...base, algorithm: "SCRYPT", cost: 1000 },
    { ...base, algorithm: "SCRYPT", cost: 1024, memoryCost: 17 },
    { ...base, algorithm: "SCRYPT", cost: 1024, parallelism: 5 },
    { ...base, algorithm: "SCRYPT", cost: 2 ** 16, memoryCost: 16 },
    { ...base, nonce: "00".repeat(1024) },
  ];

  for (const parameters of excessive) {
    const started = performance.now();
    assert.throws(
      () => parseAltchaChallenge({ parameters, signature: "s" }),
      CheckError,
      JSON.stringify({ ...parameters, nonce: parameters.nonce.length }),
    );
    assert.ok(performance.now() - started < 20);
  }

  // Allowed scrypt parameters still parse.
  assert.equal(
    parseAltchaChallenge({
      parameters: { ...base, algorithm: "SCRYPT", cost: 2 ** 16 },
    }).parameters.cost,
    2 ** 16,
  );
  assert.throws(
    () => parseAltchaChallenge({ ...makeV1Challenge(1), maxnumber: -1 }),
    CheckError,
  );
});

test("altcha solves a high-cost iterated SHA challenge", async () => {
  const challenge = makeV2Challenge(3, { algorithm: "SHA-256", cost: 5_000 });
  const parsed = parseAltchaChallenge(challenge);
  const solution = await solveAltcha(parsed);

  assert.equal(solution?.number, 3);
  verifyV2Payload(encodeAltchaPayload(parsed, solution), challenge);
});
