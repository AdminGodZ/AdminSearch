import assert from "node:assert/strict";
import test from "node:test";
import { extractAnswerTexts } from "../src/features/search/lib/answer-texts.ts";
import { calculateAnswer } from "../src/features/search/lib/calculator.ts";
import { looksLikeCalculatorExpression } from "../src/features/search/lib/calculator-query.ts";
import { instantAnswer } from "../src/features/search/server/instant-answers.ts";
import {
  getClientIp,
  getClientIpFromHeaders,
  getForwardableClientIp,
  getForwardableUserAgent,
  getForwardableUserAgentFromHeaders,
} from "../src/server/client-ip.ts";

test("calculator formats normalized expressions", () => {
  assert.equal(calculateAnswer("1+1"), "1 + 1 = 2");
  assert.equal(
    calculateAnswer("gcd(48, 18) + lcm(4, 5)"),
    "gcd(48, 18) + lcm(4, 5) = 26",
  );
  assert.equal(calculateAnswer("not a calculation"), undefined);
});

test("calculator query gate accepts supported expression syntax", () => {
  for (const query of [
    "42",
    "1 + 2 * (3 ^ 4)",
    "1e3 + .5",
    "2pi",
    "e ^ 2",
    "5!",
    "gcd(48, 18) + lcm(4, 5)",
    "log10(100) + log1p(1)",
    "nthRoot(27, 3)",
    "round(sqrt(9), 2)",
  ]) {
    assert.equal(looksLikeCalculatorExpression(query), true, query);
  }
});

test("calculator query gate covers every configured function", () => {
  for (const query of [
    "abs(4)",
    "exp(1)",
    "factorial(5)",
    "gcd(48, 18)",
    "lcm(4, 5)",
    "log(8, 2)",
    "log1p(1)",
    "log2(8)",
    "log10(100)",
    "mod(7, 4)",
    "nthRoot(27, 3)",
    "pow(2, 8)",
    "round(1.234, 2)",
    "sign(2)",
    "sqrt(9)",
  ]) {
    assert.equal(looksLikeCalculatorExpression(query), true, query);
    assert.notEqual(calculateAnswer(query), undefined, query);
  }
});

test("calculator query gate rejects ordinary searches and unknown syntax", () => {
  for (const query of [
    "",
    "not a calculation",
    "nextjs performance",
    "iphone 16 pro",
    "version 2.0",
    "2fa setup",
    "https://example.com/1+1",
    "sin(1)",
    "x = 2",
    "sqrt 9",
    "(1 + 2",
    "1, 2",
    "1".repeat(257),
  ]) {
    assert.equal(looksLikeCalculatorExpression(query), false, query);
  }
});

test("math-like invalid expressions remain safe calculator misses", () => {
  assert.equal(looksLikeCalculatorExpression("1 ++"), true);
  assert.equal(calculateAnswer("1 ++"), undefined);
});

test("answer extraction supports strings and typed answers", () => {
  assert.deepEqual(
    extractAnswerTexts([
      "legacy answer",
      {
        template: "answer/legacy.html",
        answer: "100 cm",
        url: null,
      },
      { answer: "md5 hash digest: abc123" },
      { answer: " 100 cm " },
      { answer: "" },
      { translations: [] },
      null,
    ]),
    ["legacy answer", "100 cm", "md5 hash digest: abc123"],
  );
});

test("self-info forwards only valid, bounded request metadata", () => {
  assert.equal(getForwardableClientIp("203.0.113.10"), "203.0.113.10");
  assert.equal(getForwardableClientIp("2001:db8::10"), "2001:db8::10");
  assert.equal(getForwardableClientIp("anonymous"), undefined);
  assert.equal(getForwardableClientIp("not-an-ip"), undefined);

  const request = new Request("https://example.test", {
    headers: {
      "user-agent": "A".repeat(600),
      "x-forwarded-for": "203.0.113.10",
    },
  });

  assert.equal(getForwardableUserAgent(request)?.length, 512);
  assert.equal(
    getForwardableUserAgentFromHeaders(request.headers),
    getForwardableUserAgent(request),
  );
  assert.equal(getClientIpFromHeaders(request.headers), getClientIp(request));
});

const options = {
  settings: {
    selfInfo: true,
    unitConverter: true,
    hashSearch: true,
    calculator: true,
    timeZone: true,
    uiLanguage: "en",
  },
  clientIp: "192.0.2.1",
  userAgent: "Example browser",
  now: new Date("2026-01-01T10:00:00.000Z"),
};

test("recognized local commands answer directly", async () => {
  assert.equal(await instantAnswer("ip", options), options.clientIp);
  assert.equal(await instantAnswer("user-agent", options), options.userAgent);
  assert.equal(await instantAnswer("avg 1 2 3", options), "avg = 2");
  assert.equal(await instantAnswer("range -10 5 20", options), "range = 30");
  assert.equal(
    await instantAnswer("sha256 hello", options),
    "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  );
  assert.equal(await instantAnswer("1+1", options), "1 + 1 = 2");
  assert.equal(await instantAnswer("100 cm to m", options), "100 cm = 1 m");
  assert.match(
    await instantAnswer("time Berlin", options),
    /^Europe\/Berlin .*11:00:00/u,
  );
  assert.match(await instantAnswer("random uuid", options), /^[a-f0-9-]{36}$/u);
  assert.equal((await instantAnswer("random string 20", options)).length, 20);
  assert.equal(await instantAnswer("random number 20 20", options), "20");
});

test("disabled helpers and ordinary terms fall through to normal search", async () => {
  for (const query of [
    "ip",
    "user-agent",
    "1+1",
    "time Berlin",
    "tor check",
    "3 km in m",
  ]) {
    assert.equal(
      await instantAnswer(query, { ...options, settings: {} }),
      undefined,
      query,
    );
  }
  for (const query of [
    "pi",
    "42",
    "random",
    "weather",
    "1 ++",
    "avg 10",
    "time travel",
    "fable 5.2",
    "2026-12-13",
    "800-555-0123",
    "978-0-13-110362-7",
  ]) {
    assert.equal(await instantAnswer(query, options), undefined, query);
  }
});

test("a disabled hash helper never releases command text to a provider", async () => {
  const { isPrivateQuery } = await import(
    "../src/features/search/lib/private-queries.ts"
  );
  for (const prefix of [
    "md5",
    "sha-1",
    "sha224",
    "SHA256",
    "sha-384",
    "sha512",
  ]) {
    const query = `${prefix} paper airplane`;
    assert.equal(isPrivateQuery(query), true);
    assert.equal(
      await instantAnswer(query, { ...options, settings: {} }),
      "Hash calculation is disabled.",
    );
  }
  assert.equal(isPrivateQuery("sha256"), false);
});
