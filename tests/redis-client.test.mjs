import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createServer } from "node:net";
import test, { after } from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/"))
      return next(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    return next(specifier, context);
  },
});

const { getRedisClient } = await import("../src/server/redis.ts");
const { createRateLimitChecker } = await import("../src/server/rate-limit.ts");

const options = { maxRequests: 100, windowMs: 60_000 };
const cleanup = [];
after(() => {
  for (const client of globalThis.__adminsearchRedisClients?.values() ?? [])
    client?.disconnect();
  for (const close of cleanup) close();
});

/** Listens on `port`; `reply` maps a command name to raw RESP, or nothing. */
async function redisServer(reply, port = 0) {
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.on("data", (data) => {
      for (const [, name] of data
        .toString()
        .matchAll(/\*\d+\r\n\$\d+\r\n(\w+)\r\n/gu)) {
        const answer = reply(name.toLowerCase());
        if (answer) socket.write(answer);
      }
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const close = () => {
    for (const socket of sockets) socket.destroy();
    server.close();
  };
  cleanup.push(close);
  return { port: server.address().port, close };
}

const answers = (name) =>
  name.startsWith("eval")
    ? "*2\r\n:7\r\n:5000\r\n"
    : name === "hello"
      ? "-ERR unknown command 'HELLO'\r\n"
      : "+OK\r\n";

/** Runs one check and fails when it takes longer than `limitMs`. */
async function check(checker, limitMs) {
  const timeout = Promise.withResolvers();
  const timer = setTimeout(
    () => timeout.reject(new Error(`no answer within ${limitMs} ms`)),
    limitMs,
  );
  try {
    return await Promise.race([
      checker(`redis-${crypto.randomUUID()}`, options),
      timeout.promise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

test("a Redis that accepts connections but never answers cannot stall requests", async () => {
  const { port } = await redisServer(() => undefined);
  const redis = getRedisClient(`redis://127.0.0.1:${port}`);
  const checker = createRateLimitChecker(() => redis);

  // The connection and one reconnect are given up, both without an answer.
  let closes = 0;
  const givenUp = new Promise((resolve) => {
    redis.on("close", () => {
      closes += 1;
      if (closes === 2) resolve();
    });
  });

  assert.equal((await check(checker, 1_500)).remaining, 99, "memory fallback");
  await givenUp;
  for (let index = 0; index < 5; index += 1) await check(checker, 100);
});

test("requests do not wait for the reconnect backoff of an unreachable Redis", async () => {
  const { port, close } = await redisServer(answers);
  close();
  const redis = getRedisClient(`redis://127.0.0.1:${port}`);
  const checker = createRateLimitChecker(() => redis);

  assert.equal((await check(checker, 1_000)).remaining, 99, "memory fallback");
  for (let index = 0; index < 20; index += 1) {
    await check(checker, 100);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  // The client keeps reconnecting on its own and is used again.
  await redisServer(answers, port);
  if (redis.status !== "ready")
    await new Promise((resolve) => redis.once("ready", resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await check(checker, 1_000)).remaining, 93, "Redis count");
});

test("a dropped connection is retried once before Redis is given up", async () => {
  const first = await redisServer(answers);
  const redis = getRedisClient(`redis://127.0.0.1:${first.port}`);
  const checker = createRateLimitChecker(() => redis);
  assert.equal((await check(checker, 1_000)).remaining, 93);

  first.close();
  await redisServer(answers, first.port);
  await new Promise((resolve) => redis.once("close", resolve));
  assert.equal((await check(checker, 1_000)).remaining, 93, "waited for Redis");
});

test("an unusable Redis URL means memory only, not a failing search", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (line) => warnings.push(line));

  for (const url of [
    "redis://a b",
    "redis://host:99999",
    "redis://user:se%zzcret@host:6379",
  ]) {
    assert.equal(getRedisClient(url), null, url);
    assert.equal(getRedisClient(url), null, `${url} again`);
  }
  assert.equal(warnings.length, 3, "one warning per URL");
  assert.doesNotMatch(warnings.join(), /cret|host|a b/u);

  assert.equal(getRedisClient(" "), null, "a blank value is not localhost");
  assert.equal(
    getRedisClient(" redis://127.0.0.1:6 "),
    getRedisClient("redis://127.0.0.1:6"),
  );
});
