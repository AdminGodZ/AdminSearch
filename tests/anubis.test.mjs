import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  ANUBIS_PASS_PATH,
  parseAnubisChallenge,
  passAnubisChallenge,
  solveAnubisChallenge,
  submitAnubisSolution,
} from "../src/server/engines/anubis.ts";
import { CheckError } from "../src/server/engines/solver-threads.ts";

const realChallengePage = readFileSync(
  new URL(
    "./fixtures/engines/startpage/anubis-challenge.html",
    import.meta.url,
  ),
  "utf8",
);

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function challengePage({
  algorithm = "fast",
  difficulty = 2,
  id = "test-challenge",
  randomData = "ab".repeat(64),
  basePrefix = "",
} = {}) {
  const data = {
    rules: { algorithm, difficulty },
    challenge: { id, method: algorithm, randomData, difficulty, spent: false },
  };

  return `<!doctype html><html><head>
<script id="anubis_version" type="application/json">"v1.26.4"
</script><script id="anubis_challenge" type="application/json">${JSON.stringify(data)}
</script><script id="anubis_base_prefix" type="application/json">${JSON.stringify(basePrefix)}
</script></head><body><p id="status">Loading...</p></body></html>`;
}

function response(body, overrides = {}) {
  return {
    status: 200,
    url: "https://search.example/results?q=1",
    headers: new Headers(),
    body,
    ...overrides,
  };
}

describe("parseAnubisChallenge", () => {
  test("reads the real Startpage challenge (Anubis v1.26.4)", () => {
    const challenge = parseAnubisChallenge(realChallengePage);

    assert.deepEqual(challenge, {
      algorithm: "fast",
      difficulty: 6,
      id: "01a26b28-aa66-7468-87e5-f731658538f9",
      randomData:
        "9c9700340ad7d57c85078ff5c8fcc6d545b96e329a1bdea68bf1bc3173f6b52e27a4c13c5b5e94f6143b201e00fe19bf16f250258cd5583caf7fc090d2b56d87",
      basePrefix: "",
    });
  });

  test("ignores pages and challenge types that are not proof-of-work", () => {
    assert.equal(
      parseAnubisChallenge("<html><body>hi</body></html>"),
      undefined,
    );
    assert.equal(
      parseAnubisChallenge(challengePage({ algorithm: "metarefresh" })),
      undefined,
    );
    assert.equal(
      parseAnubisChallenge(challengePage({ algorithm: "preact" })),
      undefined,
    );
    assert.equal(
      parseAnubisChallenge(
        '<script id="anubis_challenge" type="application/json">{broken</script>',
      ),
      undefined,
    );
    assert.equal(
      parseAnubisChallenge(challengePage({ difficulty: { toString: 0 } })),
      undefined,
    );
  });

  test("reads broken pages in linear time", () => {
    for (const body of [
      `anubis_challenge${"<script id=x ".repeat(32_000)}`,
      '<script id="anubis_challenge">'.repeat(32_000),
      `<script ${"id=anubis_challenge ".repeat(32_000)}`,
      `anubis_challenge${"<div>".repeat(100_000)}`,
      `anubis_challenge${"<script></script>".repeat(100_000)}`,
    ]) {
      // CPU time, so that other work on the machine does not count.
      const started = process.threadCpuUsage();
      assert.equal(parseAnubisChallenge(body), undefined);
      const elapsed = process.threadCpuUsage(started).user / 1000;
      assert.ok(elapsed < 1_000, `${body.slice(0, 40)}: ${elapsed} ms`);
    }
  });

  test("accepts the slow algorithm, old string challenges and a base prefix", () => {
    assert.equal(
      parseAnubisChallenge(challengePage({ algorithm: "slow" }))?.algorithm,
      "slow",
    );
    assert.equal(
      parseAnubisChallenge(challengePage({ basePrefix: "/anubis/" }))
        ?.basePrefix,
      "/anubis",
    );

    const old = parseAnubisChallenge(
      '<script id="anubis_challenge" type="application/json">{"rules":{"algorithm":"fast","difficulty":4},"challenge":"deadbeef"}</script>',
    );
    assert.equal(old?.randomData, "deadbeef");
    assert.equal(old?.id, undefined);
  });
});

describe("solveAnubisChallenge", () => {
  const challenge = parseAnubisChallenge(challengePage());

  test("solves challenges of every length", async () => {
    // Around the edges where the nonce or the padding starts a new block.
    const lengths = [1, 2, 3, 41, 44, 45, 47, 48, 52, 55, 56, 60, 63, 64, 128];
    const prefixes = lengths.map((length) => "x".repeat(length));

    for (const randomData of [...prefixes, "ü€"]) {
      const { nonce, hash } = await solveAnubisChallenge({
        ...challenge,
        randomData,
        difficulty: 3,
      });
      assert.equal(hash, sha256(randomData + nonce));
      assert.ok(hash.startsWith("000"), `${randomData.length}: ${hash}`);
    }
  });

  test("solves Startpage's difficulty", async () => {
    const real = parseAnubisChallenge(realChallengePage);
    const { nonce, hash, elapsedMs } = await solveAnubisChallenge(real);

    assert.equal(hash, sha256(real.randomData + nonce));
    assert.ok(hash.startsWith("000000"));
    assert.ok(Number.isInteger(elapsedMs));
  });

  test("continues with longer nonces when the short ones run out", async () => {
    // With this length the first nonces have 5 digits, and none is valid.
    const randomData = "y".repeat(63);
    for (let nonce = 10_000; nonce < 100_000; nonce++) {
      assert.ok(!sha256(randomData + nonce).startsWith("00000"));
    }
    const { nonce, hash } = await solveAnubisChallenge({
      ...challenge,
      randomData,
      difficulty: 5,
    });
    assert.equal(String(nonce).length, 9);
    assert.equal(hash, sha256(randomData + nonce));
    assert.ok(hash.startsWith("00000"));
  });

  test("refuses difficulties above the cap", async () => {
    await assert.rejects(
      solveAnubisChallenge({ ...challenge, difficulty: 8 }),
      new CheckError("difficulty 8 is above the cap of 7"),
    );
  });
});

describe("submitAnubisSolution", () => {
  const solution = { nonce: 4220097, hash: "000000abc", elapsedMs: 241 };

  test("builds the pass-challenge request the v1.26 client sends", () => {
    const challenge = parseAnubisChallenge(realChallengePage);
    const request = submitAnubisSolution(
      challenge,
      solution,
      "https://www.startpage.com/sp/search",
    );
    const url = new URL(request.url);

    assert.equal(request.method, "GET");
    assert.equal(url.origin, "https://www.startpage.com");
    assert.equal(url.pathname, ANUBIS_PASS_PATH);
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      id: "01a26b28-aa66-7468-87e5-f731658538f9",
      response: "000000abc",
      nonce: "4220097",
      redir: "https://www.startpage.com/sp/search",
      elapsedTime: "241",
    });
    assert.equal(
      request.headers.referer,
      "https://www.startpage.com/sp/search",
    );
  });

  test("honours the base prefix", () => {
    const challenge = parseAnubisChallenge(
      challengePage({ basePrefix: "/guard" }),
    );
    const request = submitAnubisSolution(
      challenge,
      { ...solution, elapsedMs: 0 },
      "https://site.example/a?b=1",
    );
    const url = new URL(request.url);

    assert.equal(url.origin, "https://site.example");
    assert.equal(url.pathname, `/guard${ANUBIS_PASS_PATH}`);
    assert.equal(url.searchParams.get("redir"), "https://site.example/a?b=1");
    assert.equal(url.searchParams.get("elapsedTime"), "1");
  });

  test("refuses a base prefix that leaves the page's origin", () => {
    const pageUrl = "https://site.example/a";

    for (const basePrefix of [
      "//evil.example",
      "///evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "https://evil.example",
      "evil.example",
      "@evil.example",
      "/x?y=",
      "/x#",
      "/../..",
      "/a/./b",
    ]) {
      const challenge = {
        ...parseAnubisChallenge(challengePage()),
        basePrefix,
      };
      assert.throws(
        () => submitAnubisSolution(challenge, solution, pageUrl),
        CheckError,
        basePrefix,
      );
    }
  });
});

describe("passAnubisChallenge", () => {
  const page = challengePage({ difficulty: 2 });

  test("solves and submits once, without following the redirect", async () => {
    const requests = [];
    const { nonce } = await passAnubisChallenge(
      response(page),
      async (request) => {
        requests.push(request);
        return response("", { status: 302, url: request.url });
      },
    );

    assert.equal(requests.length, 1);
    assert.equal(requests[0].keepRedirect, true);

    const url = new URL(requests[0].url);
    assert.equal(url.pathname, ANUBIS_PASS_PATH);
    assert.equal(url.searchParams.get("nonce"), String(nonce));
    assert.equal(
      url.searchParams.get("response"),
      sha256("ab".repeat(64) + nonce),
    );
  });

  test("reports a rejected solution or a new challenge", async () => {
    await assert.rejects(
      passAnubisChallenge(response(page), async (request) =>
        response("invalid response", { status: 403, url: request.url }),
      ),
      new CheckError("solution rejected (HTTP 403)"),
    );
    await assert.rejects(
      passAnubisChallenge(response(page), async () => response(page)),
      new CheckError("solution rejected (HTTP 200)"),
    );
  });

  test("sends nothing for a page it cannot or must not solve", async () => {
    for (const [body, reason] of [
      ["<form action='/sp/captcha'></form>", /no proof-of-work/u],
      // Refused before any work is done.
      [challengePage({ basePrefix: "//evil.example" }), /base prefix/u],
      [challengePage({ difficulty: 8 }), /above the cap/u],
    ]) {
      await assert.rejects(
        passAnubisChallenge(response(body), () =>
          assert.fail("no request expected"),
        ),
        (error) => error instanceof CheckError && reason.test(error.message),
      );
    }
  });
});
