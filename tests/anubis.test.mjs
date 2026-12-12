import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import {
  ANUBIS_PASS_PATH,
  AnubisError,
  parseAnubisChallenge,
  passAnubisChallenge,
  searchAnubisNonces,
  solveAnubisChallenge,
  submitAnubisSolution,
} from "../src/server/engines/anubis.ts";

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
      version: "v1.26.4",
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

describe("searchAnubisNonces", () => {
  test("hashes match node:crypto across block boundaries", () => {
    // Prefix lengths around the 55/56/64-byte padding edges.
    for (const length of [0, 1, 50, 54, 55, 56, 60, 63, 64, 65, 119, 128]) {
      const prefix = "x".repeat(length);

      for (const start of [0, 9, 10, 99_999, 123_456_789]) {
        const found = searchAnubisNonces(prefix, 0, start, 1, 1);
        assert.deepEqual(found, [start, sha256(prefix + start)]);
      }
    }

    assert.deepEqual(searchAnubisNonces("ü€", 0, 7, 1, 1), [7, sha256("ü€7")]);
  });

  test("finds the first nonce with enough leading zeros", () => {
    const prefix = "ab".repeat(64);
    const [nonce, hash] = searchAnubisNonces(prefix, 3, 0, 1, 1_000_000);

    assert.equal(hash, sha256(prefix + nonce));
    assert.ok(hash.startsWith("000"));

    for (let n = 0; n < nonce; n++) {
      assert.ok(!sha256(prefix + n).startsWith("000"), `missed nonce ${n}`);
    }

    assert.equal(searchAnubisNonces(prefix, 3, 0, 1, nonce), null);
  });
});

describe("solveAnubisChallenge", () => {
  const challenge = parseAnubisChallenge(challengePage({ difficulty: 3 }));

  for (const threads of [0, 2]) {
    test(`solves a low-difficulty challenge (threads: ${threads})`, async () => {
      const solution = await solveAnubisChallenge(challenge, { threads });

      assert.equal(
        solution.hash,
        sha256(challenge.randomData + solution.nonce),
      );
      assert.ok(solution.hash.startsWith("000"));
      assert.ok(Number.isInteger(solution.elapsedMs));
    });
  }

  test("keeps the event loop responsive on the main thread", async () => {
    const harder = { ...challenge, difficulty: 5 };
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 1);

    try {
      const solution = await solveAnubisChallenge(harder, { threads: 0 });
      assert.ok(solution.hash.startsWith("00000"));

      if (solution.elapsedMs > 50) {
        assert.ok(
          ticks > 5,
          `only ${ticks} timer ticks in ${solution.elapsedMs} ms`,
        );
      }
    } finally {
      clearInterval(timer);
    }
  });

  test("refuses difficulties above the cap", async () => {
    const real = parseAnubisChallenge(realChallengePage);

    await assert.rejects(
      solveAnubisChallenge({ ...real, difficulty: 7 }),
      AnubisError,
    );
    await assert.rejects(
      solveAnubisChallenge(real, { maxDifficulty: 4 }),
      /difficulty 6 is above the cap of 4/u,
    );
    await assert.rejects(
      solveAnubisChallenge({ ...real, difficulty: 9 }, { maxDifficulty: 20 }),
      /above the cap of 8/u,
    );
  });

  for (const threads of [0, 2]) {
    test(`aborts on signal and time limit (threads: ${threads})`, async () => {
      const impossible = { ...challenge, difficulty: 8 };
      const options = { threads, maxDifficulty: 8 };

      await assert.rejects(
        solveAnubisChallenge(impossible, {
          ...options,
          signal: AbortSignal.abort(new Error("stop")),
        }),
        /stop/u,
      );

      const controller = new AbortController();
      const started = performance.now();
      setTimeout(() => controller.abort(new Error("cancelled")), 30);
      await assert.rejects(
        solveAnubisChallenge(impossible, {
          ...options,
          signal: controller.signal,
        }),
        /cancelled/u,
      );
      assert.ok(performance.now() - started < 1_000);

      await assert.rejects(
        solveAnubisChallenge(impossible, { ...options, timeLimitMs: 30 }),
        (error) => error.name === "TimeoutError",
      );
    });
  }
});

describe("submitAnubisSolution", () => {
  const solution = { nonce: 4220097, hash: "000000abc", elapsedMs: 241 };

  test("builds the pass-challenge request the v1.26 client sends", () => {
    const challenge = parseAnubisChallenge(realChallengePage);
    const request = submitAnubisSolution(challenge, solution, {
      pageUrl: "https://www.startpage.com/sp/search",
    });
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

  test("honours the base prefix and resolves relative redirects", () => {
    const challenge = parseAnubisChallenge(
      challengePage({ basePrefix: "/guard" }),
    );
    const request = submitAnubisSolution(
      challenge,
      { ...solution, elapsedMs: 0 },
      { pageUrl: "https://site.example/a?b=1" },
    );
    const url = new URL(request.url);

    assert.equal(url.origin, "https://site.example");
    assert.equal(url.pathname, `/guard${ANUBIS_PASS_PATH}`);
    assert.equal(url.searchParams.get("redir"), "https://site.example/a?b=1");
    assert.equal(url.searchParams.get("elapsedTime"), "1");

    const relative = submitAnubisSolution(challenge, solution, {
      pageUrl: "https://site.example/a",
      redirect: "/home",
    });
    assert.equal(
      new URL(relative.url).searchParams.get("redir"),
      "https://site.example/home",
    );
  });

  test("refuses a base prefix or redirect that leaves the page's origin", () => {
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
        () => submitAnubisSolution(challenge, solution, { pageUrl }),
        AnubisError,
        basePrefix,
      );
    }

    const challenge = parseAnubisChallenge(challengePage());

    for (const redirect of [
      "https://evil.example/",
      "//evil.example/",
      "http://site.example/a",
      "https://site.example:8443/a",
    ]) {
      assert.throws(
        () => submitAnubisSolution(challenge, solution, { pageUrl, redirect }),
        AnubisError,
        redirect,
      );
    }
  });
});

describe("passAnubisChallenge", () => {
  const page = challengePage({ difficulty: 2 });

  test("solves, submits once and returns the redirect target", async () => {
    const requests = [];
    const result = await passAnubisChallenge(
      response(page),
      async (request) => {
        requests.push(request);
        return response("<html>results</html>");
      },
      { threads: 0 },
    );

    assert.equal(result.passed, true);
    assert.equal(result.response.body, "<html>results</html>");
    assert.equal(requests.length, 1);

    const url = new URL(requests[0].url);
    assert.equal(url.pathname, ANUBIS_PASS_PATH);
    assert.equal(
      url.searchParams.get("response"),
      sha256("ab".repeat(64) + url.searchParams.get("nonce")),
    );
  });

  test("a redirect status without following also counts as accepted", async () => {
    const result = await passAnubisChallenge(
      response(page),
      async (request) => response("", { status: 302, url: request.url }),
      { threads: 0 },
    );
    assert.equal(result.passed, true);
  });

  test("reports a rejected solution or a new challenge", async () => {
    const rejected = await passAnubisChallenge(
      response(page),
      async (request) =>
        response("invalid response", { status: 403, url: request.url }),
      { threads: 0 },
    );
    assert.equal(rejected.passed, false);
    assert.match(rejected.reason, /rejected the solution \(HTTP 403\)/u);
    assert.ok(rejected.solution);

    const again = await passAnubisChallenge(
      response(page),
      async () => response(page),
      { threads: 0 },
    );
    assert.equal(again.passed, false);
    assert.match(again.reason, /challenged again/u);
  });

  test("does nothing for pages without a proof-of-work challenge", async () => {
    let called = false;
    const result = await passAnubisChallenge(
      response("<form action='/sp/captcha'></form>"),
      async () => {
        called = true;
        return response("");
      },
    );

    assert.equal(result.passed, false);
    assert.equal(called, false);
  });

  test("a page-supplied base prefix cannot move the submission off-origin", async () => {
    let called = false;
    const started = performance.now();
    const result = await passAnubisChallenge(
      response(challengePage({ basePrefix: "//evil.example", difficulty: 6 })),
      async () => {
        called = true;
        return response("");
      },
      { threads: 0 },
    );

    assert.equal(result.passed, false);
    assert.match(result.reason, /refusing base prefix/u);
    assert.equal(result.solution, undefined);
    assert.equal(called, false);
    // Refused before solving: difficulty 6 would take far longer.
    assert.ok(performance.now() - started < 100);
  });

  test("does not submit when the difficulty is above the cap", async () => {
    let called = false;
    const result = await passAnubisChallenge(
      response(challengePage({ difficulty: 7 })),
      async () => {
        called = true;
        return response("");
      },
    );

    assert.equal(result.passed, false);
    assert.match(result.reason, /above the cap/u);
    assert.equal(called, false);
  });
});
