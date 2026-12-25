import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const sourceRoot = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return nextResolve(
        new URL(`${specifier.slice(2)}.ts`, sourceRoot).href,
        context,
      );
    }

    return nextResolve(specifier, context);
  },
});

const { checkRateLimit: defaultCheckRateLimit, ...rateLimitModule } =
  await import("../src/server/rate-limit.ts");
const { createRateLimitChecker, createRateLimitHeaders } = rateLimitModule;

// Keep the production singleton imported so this test also catches module setup errors.
assert.equal(typeof defaultCheckRateLimit, "function");

const { getClientIpFromHeaders } = await import("../src/server/client-ip.ts");

function withEnv(values, run) {
  const previous = { ...process.env };
  Object.assign(process.env, values);
  try {
    return run();
  } finally {
    for (const name of Object.keys(values)) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
}

const clientIp = (headers, hops = "1") =>
  withEnv(
    {
      RATE_LIMIT_TRUST_PROXY_HEADERS: "true",
      RATE_LIMIT_TRUSTED_PROXY_HOPS: hops,
    },
    () => getClientIpFromHeaders(new Headers(headers)),
  );

test("Redis-backed checks use one atomic command and preserve result semantics", async () => {
  const calls = [];
  const responses = [
    [1, 5_000],
    [2, 4_900],
    [3, 4_800],
  ];
  const redis = {
    async adminsearchRateLimit(...args) {
      calls.push(args);
      return responses.shift();
    },
  };
  const checkRateLimit = createRateLimitChecker(
    () => redis,
    () => 10_000,
  );
  const options = { maxRequests: 2, windowMs: 5_000 };

  assert.deepEqual(await checkRateLimit("client", options), {
    allowed: true,
    limit: 2,
    remaining: 1,
    resetAt: 15_000,
  });
  assert.deepEqual(await checkRateLimit("client", options), {
    allowed: true,
    limit: 2,
    remaining: 0,
    resetAt: 14_900,
  });
  assert.deepEqual(await checkRateLimit("client", options), {
    allowed: false,
    limit: 2,
    remaining: 0,
    resetAt: 14_800,
  });
  assert.deepEqual(calls, [
    ["adminsearch:ratelimit:client", 5_000],
    ["adminsearch:ratelimit:client", 5_000],
    ["adminsearch:ratelimit:client", 5_000],
  ]);
});

test("Redis failures retain the bounded memory fallback and window reset", async () => {
  let currentTime = 20_000;
  let redisAttempts = 0;
  const redis = {
    async adminsearchRateLimit() {
      redisAttempts += 1;
      throw new Error("Redis unavailable");
    },
  };
  const checkRateLimit = createRateLimitChecker(
    () => redis,
    () => currentTime,
  );
  const options = { maxRequests: 2, windowMs: 1_000 };
  const key = `fallback-${crypto.randomUUID()}`;

  assert.deepEqual(await checkRateLimit(key, options), {
    allowed: true,
    limit: 2,
    remaining: 1,
    resetAt: 21_000,
  });
  assert.deepEqual(await checkRateLimit(key, options), {
    allowed: true,
    limit: 2,
    remaining: 0,
    resetAt: 21_000,
  });
  assert.deepEqual(await checkRateLimit(key, options), {
    allowed: false,
    limit: 2,
    remaining: 0,
    resetAt: 21_000,
  });

  currentTime = 21_000;

  assert.deepEqual(await checkRateLimit(key, options), {
    allowed: true,
    limit: 2,
    remaining: 1,
    resetAt: 22_000,
  });
  assert.equal(redisAttempts, 4);
});

test("a malformed Redis reply falls back to memory instead of locking clients out", async () => {
  for (const reply of ["OK", [], [null, null], ["x", "y"], {}, null]) {
    const checkRateLimit = createRateLimitChecker(
      () => ({ adminsearchRateLimit: async () => reply }),
      () => 25_000,
    );
    assert.deepEqual(
      await checkRateLimit(`malformed-${crypto.randomUUID()}`, {
        maxRequests: 2,
        windowMs: 1_000,
      }),
      { allowed: true, limit: 2, remaining: 1, resetAt: 26_000 },
      JSON.stringify(reply),
    );
  }
});

test("missing Redis configuration uses the same memory limiter", async () => {
  const checkRateLimit = createRateLimitChecker(
    () => null,
    () => 30_000,
  );
  const result = await checkRateLimit(`memory-${crypto.randomUUID()}`, {
    maxRequests: 5,
    windowMs: 2_000,
  });

  assert.deepEqual(result, {
    allowed: true,
    limit: 5,
    remaining: 4,
    resetAt: 32_000,
  });
});

test("rate-limit headers retain their exact wire format", () => {
  assert.deepEqual(
    createRateLimitHeaders({
      allowed: true,
      limit: 30,
      remaining: 29,
      resetAt: 123_456,
    }),
    {
      "x-ratelimit-limit": "30",
      "x-ratelimit-remaining": "29",
      "x-ratelimit-reset": "123456",
    },
  );
});

test("copies of the module share one memory limiter", async () => {
  // Next.js can load the module once for the page and once for the API route.
  const copies = await Promise.all(
    ["page", "route"].map(
      (copy) => import(`../src/server/rate-limit.ts?copy=${copy}`),
    ),
  );
  const [page, route] = copies.map((copy) =>
    copy.createRateLimitChecker(
      () => null,
      () => 40_000,
    ),
  );
  const key = `copies-${crypto.randomUUID()}`;
  const options = { maxRequests: 2, windowMs: 5_000 };

  assert.equal((await page(key, options)).allowed, true);
  assert.equal((await route(key, options)).allowed, true);
  assert.equal((await page(key, options)).allowed, false);
  assert.equal((await route(key, options)).allowed, false);
});

test("changing the address inside an IPv6 /64 does not reset the limit", async () => {
  const keys = [];
  const redis = {
    async adminsearchRateLimit(key) {
      keys.push(key.replace("adminsearch:ratelimit:", ""));
      return [1, 5_000];
    },
  };
  const checkRateLimit = createRateLimitChecker(() => redis);

  for (const key of [
    "2001:db8:1:2::1",
    "2001:0DB8:1:2:ffff:ffff:ffff:ffff",
    "autocomplete:2001:db8:1:2:3:4:5:6",
    "2001:db8:1:3::1",
    "2001:db8::1",
    "::1",
    "fe80::1%eth0",
    "203.0.113.10",
    "autocomplete:203.0.113.10",
    "autocomplete:anonymous",
    "anonymous",
  ]) {
    await checkRateLimit(key);
  }

  assert.deepEqual(keys, [
    "2001:db8:1:2::/64",
    "2001:db8:1:2::/64",
    "autocomplete:2001:db8:1:2::/64",
    "2001:db8:1:3::/64",
    "2001:db8:0:0::/64",
    "0:0:0:0::/64",
    "fe80:0:0:0::/64",
    "203.0.113.10",
    "autocomplete:203.0.113.10",
    "autocomplete:anonymous",
    "anonymous",
  ]);
});

test("the client is the entry the trusted proxies added, whatever a client sends", () => {
  const forwarded = (value, hops) =>
    clientIp({ "x-forwarded-for": value }, hops);

  assert.equal(forwarded("203.0.113.10"), "203.0.113.10");
  assert.equal(forwarded("6.6.6.6, 203.0.113.10"), "203.0.113.10");
  assert.equal(forwarded("6.6.6.6, , 203.0.113.10,"), "203.0.113.10");
  assert.equal(
    forwarded("6.6.6.6, 203.0.113.10, 10.0.0.2", "2"),
    "203.0.113.10",
  );
  assert.equal(
    clientIp({ "x-forwarded-for": "203.0.113.10", "x-real-ip": "6.6.6.6" }),
    "203.0.113.10",
  );
  assert.equal(clientIp({ "x-real-ip": "203.0.113.10" }), "203.0.113.10");
  assert.equal(clientIp({}), "anonymous");
  assert.equal(
    withEnv({ RATE_LIMIT_TRUST_PROXY_HEADERS: "false" }, () =>
      getClientIpFromHeaders(new Headers({ "x-forwarded-for": "6.6.6.6" })),
    ),
    "anonymous",
  );
});

test("a header named by the owner has the client address before any other", () => {
  const named = (headers, name = "X-Real-IP") =>
    withEnv({ RATE_LIMIT_CLIENT_IP_HEADER: name }, () => clientIp(headers));
  const forwarded = { "x-forwarded-for": "203.0.113.20, 203.0.113.30" };

  assert.equal(
    named({ ...forwarded, "x-real-ip": "203.0.113.10" }),
    "203.0.113.10",
  );
  // Without a usable value the forwarded list still counts.
  assert.equal(named(forwarded), "203.0.113.30");
  assert.equal(named({ ...forwarded, "x-real-ip": "unknown" }), "203.0.113.30");
  for (const name of ["", "not a header"])
    assert.equal(named(forwarded, name), "203.0.113.30", name);
});

test("a port or an IPv4-mapped form does not make a client look new", () => {
  for (const [value, expected] of [
    ["203.0.113.10:50123", "203.0.113.10"],
    ["::ffff:203.0.113.10", "203.0.113.10"],
    ["[::ffff:203.0.113.10]:50123", "203.0.113.10"],
    ["[2001:db8::10]:50123", "2001:db8::10"],
    ["[2001:db8::10]", "2001:db8::10"],
    ["2001:db8::10", "2001:db8::10"],
    ["unknown", "unknown"],
  ]) {
    assert.equal(clientIp({ "x-forwarded-for": value }), expected, value);
    assert.equal(clientIp({ "x-real-ip": value }), expected, value);
  }
});
