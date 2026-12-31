import assert from "node:assert/strict";
import test from "node:test";
import { calculateAnswer } from "../src/features/search/lib/calculator.ts";
import { looksLikeCalculatorExpression } from "../src/features/search/lib/calculator-query.ts";
import {
  localizeTimes,
  minutesAheadOfUtc,
} from "../src/features/search/lib/time-zone.ts";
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
  assert.equal(calculateAnswer("log(100)"), "log(100) = 2");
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
};

test("recognized local commands answer directly", async () => {
  for (const query of [
    "ip",
    "my ip",
    "what is my ip address?",
    "What’s my IP",
    "wie ist meine ip-adresse",
  ])
    assert.equal(await instantAnswer(query, options), options.clientIp, query);
  assert.equal(await instantAnswer("user-agent", options), options.userAgent);
  assert.equal(await instantAnswer("avg 1 2 3", options), "avg = 2");
  assert.equal(await instantAnswer("range -10 5 20", options), "range = 30");
  assert.equal(
    await instantAnswer("sha256 hello", options),
    "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  );
  assert.equal(await instantAnswer("1+1", options), "1 + 1 = 2");
  assert.equal(await instantAnswer("100 cm to m", options), "100 cm = 1 m");
  assert.deepEqual(await instantAnswer("time Berlin", options), {
    kind: "clock",
    zone: "Europe/Berlin",
    place: "Berlin",
  });
  assert.match(await instantAnswer("random uuid", options), /^[a-f0-9-]{36}$/u);
  assert.equal((await instantAnswer("random string 20", options)).length, 20);
  // The browser draws numbers, see tools.test.mjs.
  assert.equal(await instantAnswer("random number 20 20", options), undefined);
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
    "what is ip",
    "ip address",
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

const german = {
  ...options,
  settings: { ...options.settings, uiLanguage: "de" },
};

async function assertAnswers(context, expected) {
  for (const [query, answer] of Object.entries(expected)) {
    assert.equal(await instantAnswer(query, context), answer, query);
  }
}

test("negative numbers can be calculated", async () => {
  await assertAnswers(options, {
    "-5 + 10": "-5 + 10 = 5",
    "2 * -3": "2 * -3 = -6",
    "2^-1": "2 ^ (-1) = 0.5",
    "abs(-4)": "abs(-4) = 4",
    "round(-2.6)": "round(-2.6) = -3",
  });
});

test("calculated numbers show neither binary rounding noise nor invented digits", async () => {
  await assertAnswers(options, {
    "0.1 + 0.2": "0.1 + 0.2 = 0.3",
    "123456789012.345*1": "123456789012.345 * 1 = 123456789012.345",
    "1.1 * 3": "1.1 * 3 = 3.3",
    "4.35 * 100": "4.35 * 100 = 435",
    "33.33 - 33": "33.33 - 33 = 0.33",
    "10^15 / 7": "10 ^ 15 / 7 = 142857142857143",
    "2^53 - 1": "2 ^ 53 - 1 = 9007199254740991",
    "2^64": "2 ^ 64 = 1.844674407371e+19",
    "sum 0.1 0.2": "sum = 0.3",
    "150000 * 2": "150000 * 2 = 300000",
    "0.00001 * 2": "0.00001 * 2 = 0.00002",
  });
});

test("results without a finite value are ordinary searches", async () => {
  for (const query of ["1/0", "0/0", "200!", "9^9^9^9", "sqrt(-4)"]) {
    assert.equal(await instantAnswer(query, options), undefined, query);
  }
});

test("phone numbers, dates and signed numbers are not calculated", async () => {
  for (const query of [
    "+49",
    "-40",
    "(42)",
    "+491701234567",
    "+49 (89) 1234567",
    "+49-3012345678",
    "(555) 123-4567",
    "(555)-123-4567",
    "1 (800) 273-8255",
    "(030) 123456",
    "030/1234567",
    "08/15",
    "9/11",
    "24/7",
    "12/25/2026",
    "2026/12/25",
  ]) {
    assert.equal(await instantAnswer(query, options), undefined, query);
  }
  await assertAnswers(options, {
    "10-5": "10 - 5 = 5",
    "100/5/2": "100 / 5 / 2 = 10",
    "2(300)": "2 (300) = 600",
    "(100) - 50": "(100) - 50 = 50",
    "0.5 * 3": "0.5 * 3 = 1.5",
    "100 * 1e-05": "100 * 0.00001 = 0.001",
  });
});

test("number formats that could mean something else get no local answer", async () => {
  for (const query of [
    "sum 1,5 2,5",
    "sum 1,000 2,000",
    "sum 1,000,000",
    "avg 1,000, 2,000",
  ]) {
    assert.equal(await instantAnswer(query, options), undefined, query);
  }
  // English notation, and a list whose commas could be decimal marks.
  for (const query of [
    "2,500.000 km in m",
    "1,234,567 * 2",
    "sum 1,5",
    "sum 1.000,2.000",
    "sum 1.5,2.5",
  ]) {
    assert.equal(await instantAnswer(query, german), undefined, query);
  }
  await assertAnswers(options, {
    "1.000 km in m": "1.000 km = 1000 m",
    "sum 1,2,3": "sum = 6",
    "max 1, 2, 3": "max = 3",
    "max 1 , 2 ,3,": "max = 3",
  });
});

test("German numbers have decimal commas and dots only group digits", async () => {
  await assertAnswers(german, {
    "1234 m in km": "1234 m = 1,234 km",
    "1.234 m in km": "1234 m = 1,234 km",
    "1.000 km in m": "1000 km = 1000000 m",
    "1.234,5 m in km": "1234,5 m = 1,2345 km",
    "-1,5 °C in °F": "-1,5 °C = 29,3 °F",
    "1,5 * 3": "1,5 * 3 = 4,5",
    "1,05*3": "1,05 * 3 = 3,15",
    "1.000 * 3": "1000 * 3 = 3000",
    "1.234.567,5 + 1": "1234567,5 + 1 = 1234568,5",
    "1.234-56": "1234 - 56 = 1178",
    "10 / 4": "10 / 4 = 2,5",
    "(2,5 + 1) * 2": "(2,5 + 1) * 2 = 7",
    "sqrt(2,25)": "sqrt(2,25) = 1,5",
    "pow(1,5; 2)": "pow(1,5; 2) = 2,25",
    "gcd(12, 18)": "gcd(12; 18) = 6",
    "sum 1,5 2,5": "sum = 4",
    "avg 1 2": "avg = 1,5",
    "sum 1.000 2.000,5": "sum = 3000,5",
    "sum 1,2,3": "sum = 6",
    // These dots cannot group digits.
    "1.5 km in m": "1,5 km = 1500 m",
    "0.125 * 8": "0,125 * 8 = 1",
  });
  for (const query of ["-1,5", "1.234", "(3,5)", "192.168.100.200/24"]) {
    assert.equal(await instantAnswer(query, german), undefined, query);
  }
  assert.equal(await instantAnswer("ip", german), "192.0.2.1");
});

test("places are found by their current names, with or without accents", async () => {
  for (const [query, zone, place] of [
    ["time in Kolkata", "Asia/Kolkata", "Kolkata"],
    ["time Kathmandu", "Asia/Kathmandu", "Kathmandu"],
    ["time in Kyiv", "Europe/Kyiv", "Kyiv"],
    ["time Ho Chi Minh", "Asia/Ho_Chi_Minh", "Ho Chi Minh"],
    ["time in São Paulo", "America/Sao_Paulo", "Sao Paulo"],
    ["time utc", "UTC", "UTC"],
    ["Uhrzeit Zürich", "Europe/Zurich", "Zurich"],
    [`Uhrzeit ${"Zürich".normalize("NFD")}`, "Europe/Zurich", "Zurich"],
    ["uhrzeit in zurich", "Europe/Zurich", "Zurich"],
  ]) {
    assert.deepEqual(
      await instantAnswer(query, options),
      { kind: "clock", zone, place },
      query,
    );
  }
});

test("clocks follow daylight saving and fractional offsets", () => {
  for (const [zone, date, minutes] of [
    ["Europe/Berlin", "2026-03-29T00:59:59Z", 60],
    ["Europe/Berlin", "2026-03-29T01:00:00Z", 120],
    ["Europe/Berlin", "2026-10-25T01:00:00Z", 60],
    ["Pacific/Chatham", "2026-07-01T10:00:00Z", 765],
    ["Asia/Kathmandu", "2026-07-01T10:00:00Z", 345],
    ["America/New_York", "2026-12-31T23:59:59Z", -300],
    ["Pacific/Kiritimati", "2026-12-31T23:59:59Z", 840],
    ["UTC", "2026-07-01T10:00:00Z", 0],
  ]) {
    assert.equal(minutesAheadOfUtc(new Date(date), zone), minutes, zone);
  }
});

test("American times are only for those who use them", () => {
  for (const [text, german] of [
    ["Donnerstag 5:00 AM", "Donnerstag 05:00"],
    ["31. Dez., 4:33\u202fAM UTC", "31. Dez., 04:33 UTC"],
    ["12:00 AM", "00:00"],
    ["12:30 PM", "12:30"],
    ["8:05 PM", "20:05"],
    ["9 AM–6:30 PM", "09:00–18:30"],
    ["16:51", "16:51"],
    ["28. März 2027", "28. März 2027"],
  ]) {
    assert.equal(localizeTimes(text, "de"), german);
    assert.equal(localizeTimes(text, "en"), text);
  }
});

test("places that share a name with a small time zone need the full zone name", async () => {
  for (const query of [
    "time San Juan",
    "time in Norfolk",
    "time in Petersburg",
    "time center",
    "time Christmas",
  ]) {
    assert.equal(await instantAnswer(query, options), undefined, query);
  }
  assert.equal(
    (await instantAnswer("time Pacific/Norfolk", options)).zone,
    "Pacific/Norfolk",
  );
});

test("letters that only fold to ASCII do not break or leak a command", async () => {
  // U+017F matches "s" in a case-insensitive unicode pattern.
  assert.equal(await instantAnswer("\u017fum 1 2", options), undefined);
  assert.equal(
    await instantAnswer("\u017fha256 hello", options),
    await instantAnswer("sha256 hello", options),
  );
});

test("the Tor check compares the client with the exit list", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("192.0.2.7\n"));
  const check = (clientIp) =>
    instantAnswer("tor check", {
      ...options,
      settings: { torCheck: true },
      clientIp,
    });
  assert.match(await check("192.0.2.7"), /is on the Tor exit list/u);
  assert.match(await check("192.0.2.8"), /absent/u);
});
