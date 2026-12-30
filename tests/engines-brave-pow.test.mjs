import assert from "node:assert/strict";
import { argon2Sync, createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import {
  blindPass,
  bravePassCookie,
  clearBraveChallenge,
  createBravePasses,
  parseBraveChallenge,
  passValue,
  solveBraveChallenge,
  unblindPass,
} from "../src/server/engines/brave-pow.ts";
import {
  createEngineRuntime,
  createTabSearch,
} from "../src/server/engines/index.ts";
import { CheckError } from "../src/server/engines/solver-threads.ts";

const fixture = (name) =>
  readFileSync(
    new URL(`./fixtures/engines/brave/${name}`, import.meta.url),
    "utf8",
  );
const captchaPage = fixture("captcha-429.html");
const { Point } = ristretto255;
const COOKIE = "__Secure-token#brave-search-captcha";
const query = { query: "rust", page: 1, safeSearch: 1, language: "en" };

// Test values published in brave-intl/challenge-bypass-ristretto.
const PUBLISHED = [
  {
    seed: "nwfnvlVROHqYupd8cy0IDcsPKaBI42VpEsZTPjLueu0ptyF2nOZOQ9VxM7B02DnVMe0fKFEK+0Ws4QofS3lNbw==",
    blind: "rBKvQjzCywrH+WAHjvVpB4P59cy1A0CCcYjeUioWdA0=",
    blinded: "iKt8hXS7Zyqy5/xbbknh/CuCmQM+Cti6uOibdKZBlEM=",
    signed: "OFccZ1mrx9SSrRSoj95nEVmkbMAdggfpj6haKO0BrQQ=",
    unblinded: "JFJyI4tUdjjtud9a4qZalp5i9QY4I0x/VhChVu4P714=",
  },
  {
    seed: "5aaIdCtHxa37WdTfdv0dseUe4Dscqfgqyhc+24tyk0dOvpgPkE0QyRZEK0eDoOmEhgy2yVeznDjtj1HP+qaKTQ==",
    blind: "yhpWSFSxFQRlZH9QtcmCrL1p27dYMEKs+sub7hfVbA8=",
    blinded: "qDUfb1GhqEsJg2MEo0jI5fUDsKitwSSkV6kaF3wWHBU=",
    signed: "goTV+GGlPyIodeEfRu62nWVJFpj3lXMjZY6w4ABaolc=",
    unblinded: "sgJfuuExkd+VoIXOr9gv+M7VlRnjnUtveVzWcOY6YzM=",
  },
];

test("passes are blinded and unblinded like in Brave's own library", () => {
  for (const { seed, blind, blinded, signed, unblinded } of PUBLISHED) {
    const preimage = createHash("sha512")
      .update(Buffer.from(seed, "base64"))
      .digest();
    const pass = blindPass(
      preimage,
      Point.Fn.fromBytes(Buffer.from(blind, "base64")),
    );
    assert.equal(pass.blinded, blinded);
    assert.deepEqual(
      Buffer.from(unblindPass(pass.blind, signed)),
      Buffer.from(unblinded, "base64").subarray(0, 32),
    );
  }
});

test("a pass is signed like by the program on Brave's page", () => {
  // Preimage and unblinded point; the expected value is that program's output.
  const unblinded = Buffer.from(
    "xc7h2q1BOD7VP4gjMa9eM8e0tPrEy6EEGJ++mvftextG9t3L8ccZzp3EMMPkme9uP35kKS4kveDu/4uxcRI6yeQ3Y1644jv5iSSEpklnbsveZhiHi2VTZIya1Kc/h8cg",
    "base64",
  );
  assert.equal(
    passValue("2026-12-25", unblinded.subarray(0, 64), unblinded.subarray(64)),
    "2026-12-25,xc7h2q1BOD7VP4gjMa9eM8e0tPrEy6EEGJ++mvftextG9t3L8ccZzp3EMMPkme9uP35kKS4kveDu/4uxcRI6yQ==,JuqX+ejn3vRN9hiEjYb3VCxuSw7/bSf6B5skk0tDqlaMH3W+uDB4VRydIULNGTJ6/N2iH4fhM/fG3PeW4F06TA==",
  );
});

test("the puzzle is read from the page, unless it asks for far more work", () => {
  const challenge = parseBraveChallenge(captchaPage);
  assert.equal(challenge.tokens.length, 100);
  assert.equal(challenge.setToken, "88847598ed434d947f562f58ddb9918e");
  assert.deepEqual(
    [challenge.zeroCount, challenge.iterations, challenge.memorySize],
    [1, 2, 512],
  );

  for (const [from, to] of [
    ["zero_count:1", "zero_count:3"],
    ["memory_size:512", "memory_size:65536"],
    [
      /tokens:.*memory_size:512/u,
      'tokens:["88847598ed434d947f562f58ddb9918e"],zero_count:0,hash_function_params:{iterations:1,memory_size:99999',
    ],
    ["hash_length:32", "hash_length:0"],
    ["parallelism:1", "parallelism:99"],
    ['tokens:["', 'tokens:["x","'],
    ["challengeSet:", "other:"],
  ]) {
    const page = captchaPage.replace(from, to);
    assert.notEqual(page, captchaPage, from);
    assert.equal(parseBraveChallenge(page), undefined, to);
  }

  // The order of the fields does not matter.
  const reordered = captchaPage.replace(
    /(set_token:"\w+"),(tokens:\[[^\]]+\]),(zero_count:1)/u,
    "$3,$2,$1",
  );
  assert.notEqual(reordered, captchaPage);
  assert.deepEqual(parseBraveChallenge(reordered), challenge);
});

test("a puzzle without a solution ends", async () => {
  const challenge = parseBraveChallenge(captchaPage);
  await assert.rejects(
    solveBraveChallenge({ ...challenge, zeroCount: 8, solutionLimit: 3 }),
    CheckError,
  );
});

/**
 * Brave's side: checks every solution, signs passes and takes each pass for
 * one page. Links also open with a pass that was used before.
 */
function fakeBrave({ accept = true, garble } = {}) {
  const key = 1234567890123456789n;
  const today = new Date().toISOString().slice(0, 10);
  const spent = new Set();
  const calls = [];
  const challenge = parseBraveChallenge(captchaPage);

  const validPass = (value) => {
    const [keyId, preimage, signature] = (value ?? "").split(",");
    if (keyId !== today || !signature) return false;
    const bytes = Buffer.from(preimage, "base64");
    const point = ristretto255_hasher.deriveToCurve(bytes).multiply(key);
    const secret = createHash("sha512")
      .update("hash_derive_key")
      .update(bytes)
      .update(point.toBytes())
      .digest();
    return (
      createHmac("sha512", secret)
        .update("brave-search-captcha")
        .digest("base64") === signature
    );
  };
  const reply = (request, status, body, headers = {}) => ({
    status,
    url: request.url,
    headers: new Headers(headers),
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

  const fetch = async (_engine, request) => {
    const { pathname } = new URL(request.url);
    calls.push(pathname.startsWith("/go/") ? "/go" : pathname);

    if (pathname.startsWith("/api/")) {
      // The firewall refuses a script's request with a page's headers.
      const sent = request.headers;
      assert.equal(sent["sec-fetch-dest"], "empty");
      assert.equal(sent["sec-fetch-user"], "");
      assert.equal(sent["upgrade-insecure-requests"], "");
      assert.match(
        sent.referer,
        /^https:\/\/search\.brave\.com\/(?:go|search)/u,
      );
    }

    if (pathname === "/api/tokens/keys")
      return reply(request, 200, {
        keys: [
          { key_id: "2020-01-01", public_key: "" },
          { key_id: today, public_key: "" },
          { key_id: "2999-01-01", public_key: "" },
        ],
        tokens_per_challenge: 3,
      });

    if (pathname === "/api/captcha/pow") {
      assert.equal(request.method, "POST");
      const body = request.json;
      assert.equal(body.set_token, challenge.setToken);
      assert.equal(body.key_id, today);
      assert.ok(Number.isInteger(body.taken_time));
      for (const token of challenge.tokens) {
        const hash = argon2Sync("argon2id", {
          message: token,
          nonce: body.solutions[token],
          parallelism: 1,
          tagLength: 32,
          memory: 512,
          passes: 2,
        });
        assert.ok(hash.toString("hex").startsWith("0"));
      }
      if (!accept) return reply(request, 400, {});
      return reply(request, 200, {
        signed_tokens: body.blinded_messages.map((blinded, index) =>
          index === garble
            ? "garbled"
            : Buffer.from(
                Point.fromBytes(Buffer.from(blinded, "base64"))
                  .multiply(key)
                  .toBytes(),
              ).toString("base64"),
        ),
        batch_proof: "unused",
      });
    }

    const pass = request.cookies?.[COOKIE];
    if (!validPass(pass)) return reply(request, 429, captchaPage);
    if (pathname.startsWith("/go/"))
      return reply(request, 302, "", {
        location: `https://example.org${pathname}`,
      });
    const used = { "set-cookie": `${COOKIE}=; Max-Age=0; Path=/; Secure` };
    if (spent.has(pass)) return reply(request, 429, captchaPage, used);
    spent.add(pass);
    return reply(request, 200, fixture("rust-page1.html"), used);
  };
  return { calls, fetch };
}

const count = (calls, path) => calls.filter((call) => call === path).length;

test("Brave's check is solved once, for every tab and link", async () => {
  const brave = fakeBrave();
  const runtime = createEngineRuntime();
  const logs = [];
  const options = {
    fetch: brave.fetch,
    log: (level, message) => logs.push([level, message]),
  };
  const all = createTabSearch("all", runtime, options);
  const search = (text) =>
    all.search(
      { ...query, query: text },
      { engines: ["brave"], bypassCache: true },
    );

  const first = await search("rust");
  assert.equal(first.engines[0].status, "ok");
  assert.equal(first.results.length, 18);
  assert.deepEqual(brave.calls.slice(0, 4), [
    "/search",
    "/api/tokens/keys",
    "/api/captcha/pow",
    "/search",
  ]);
  assert.equal(logs.length, 1);
  assert.match(
    logs[0].join(" "),
    /^info \[engines\] brave: automated check passed, solved in \d+ ms \(tab all\)$/u,
  );

  // Another tab sends the next pass, without being refused first.
  const videos = createTabSearch("videos", runtime, options);
  await videos.search(query, { engines: ["brave"] });
  assert.equal(count(brave.calls, "/videos"), 1);
  assert.equal(count(brave.calls, "/api/captcha/pow"), 1);
});

test("every search gets a pass of its own", async () => {
  const brave = fakeBrave();
  const all = createTabSearch("all", createEngineRuntime(), {
    fetch: brave.fetch,
    log: () => {},
  });
  const search = (text) =>
    all.search(
      { ...query, query: text },
      { engines: ["brave"], bypassCache: true },
    );

  for (const text of ["one", "two", "three"])
    assert.equal((await search(text)).engines[0].status, "ok");
  // Only the first search was refused, and one puzzle was enough.
  assert.equal(count(brave.calls, "/search"), 4);
  assert.equal(count(brave.calls, "/api/captcha/pow"), 1);

  // The three passes are used up. The next puzzle is solved right away.
  assert.equal((await search("four")).engines[0].status, "ok");
  assert.equal(count(brave.calls, "/search"), 6);
  assert.equal(count(brave.calls, "/api/captcha/pow"), 2);
});

test("a check on the link requests is solved too", async () => {
  const brave = fakeBrave();
  const search = createTabSearch("all", createEngineRuntime(), {
    fetch: async (engine, request) =>
      new URL(request.url).pathname === "/search"
        ? {
            status: 200,
            url: request.url,
            headers: new Headers(),
            body: fixture("rust-page1.html"),
          }
        : brave.fetch(engine, request),
  });
  const result = await search.search(query, { engines: ["brave"] });
  assert.equal(result.engines[0].status, "ok");
  assert.equal(result.results.length, 18);
  assert.equal(count(brave.calls, "/api/captcha/pow"), 1);
});

const pageResponse = (body) => ({
  status: 429,
  url: "https://search.brave.com/captcha",
  headers: new Headers(),
  body,
});
const request = { url: "https://search.brave.com/search", method: "GET" };

test("concurrent requests share one solve", async () => {
  const brave = fakeBrave();
  const passes = createBravePasses();
  const fetchPage = (next) => brave.fetch("brave", next);
  const clear = () =>
    clearBraveChallenge(pageResponse(captchaPage), request, passes, fetchPage);

  assert.deepEqual(await Promise.all([clear(), clear(), clear()]), [
    true,
    true,
    true,
  ]);
  // Sent before the pass arrived: worth repeating with it.
  assert.equal(await clear(), true);
  assert.equal(count(brave.calls, "/api/captcha/pow"), 1);
  assert.equal(passes.spare.length, 2);
});

test("a refused solution is not tried again at once", async () => {
  const brave = fakeBrave({ accept: false });
  const passes = createBravePasses();
  const outcomes = [];
  const clear = () =>
    clearBraveChallenge(
      pageResponse(captchaPage),
      request,
      passes,
      (next) => brave.fetch("brave", next),
      (outcome) => outcomes.push(outcome),
    );

  assert.equal(await clear(), false);
  assert.equal(await clear(), false);
  assert.equal(count(brave.calls, "/api/captcha/pow"), 1);
  assert.deepEqual(outcomes, ["failed: solution rejected (HTTP 400)"]);
  assert.deepEqual(bravePassCookie(passes), {});
});

test("a garbled signature is skipped", async () => {
  const brave = fakeBrave({ garble: 0 });
  const passes = createBravePasses();
  assert.equal(
    await clearBraveChallenge(
      pageResponse(captchaPage),
      request,
      passes,
      (next) => brave.fetch("brave", next),
    ),
    true,
  );
  assert.ok(passes.active);
  assert.equal(passes.spare.length, 1);
});

test("passes of an expired key are dropped", async () => {
  const passes = createBravePasses();
  const { preimage, blind, blinded } = blindPass();
  passes.active = "old";
  passes.spare = [{ keyId: "2020-01-01", preimage, blind, signed: blinded }];
  passes.nextSolveAt = Number.POSITIVE_INFINITY;
  assert.equal(
    await clearBraveChallenge(
      pageResponse(captchaPage),
      { ...request, cookies: bravePassCookie(passes) },
      passes,
      () => assert.fail("no request expected"),
    ),
    false,
  );
  assert.deepEqual(passes.spare, []);
});

test("Brave's slider for humans is never touched", async () => {
  const slider = captchaPage.replace(
    /challengeSet:\{.*?solution_limit:\d+\}/u,
    'captcha:{id:"abc",image:"/api/captcha/image"}',
  );
  assert.notEqual(slider, captchaPage);
  // Also not while a puzzle is being solved or with a pass to spare.
  for (const state of [
    {},
    { inflight: Promise.resolve(true) },
    { active: "pass" },
  ]) {
    assert.equal(
      await clearBraveChallenge(
        pageResponse(slider),
        request,
        { ...createBravePasses(), ...state },
        () => assert.fail("no request expected"),
      ),
      false,
    );
  }
});
