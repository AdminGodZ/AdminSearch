import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const root = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/server/engines")
      return next(new URL("server/engines/index.ts", root).href, context);
    if (specifier.startsWith("@/"))
      return next(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    return next(specifier, context);
  },
});

const { createRedisEngineStateStore } = await import(
  "../src/server/engine-state-store.ts"
);

test("the Redis engine state store prefixes keys and sets a millisecond TTL", async () => {
  const calls = [];
  const store = createRedisEngineStateStore({
    async get(key) {
      calls.push(["get", key]);
      return key.endsWith("mojeek:block") ? "{}" : null;
    },
    async set(...args) {
      calls.push(["set", ...args]);
      return "OK";
    },
  });

  assert.equal(await store.get("mojeek:block"), "{}");
  assert.equal(await store.get("brave:block"), null);
  await store.set("mojeek:cookies", "value", 1234.2);
  await store.set("mojeek:block", "value", 0);
  assert.deepEqual(calls, [
    ["get", "adminsearch:engine-state:v1:mojeek:block"],
    ["get", "adminsearch:engine-state:v1:brave:block"],
    ["set", "adminsearch:engine-state:v1:mojeek:cookies", "value", "PX", 1235],
    ["set", "adminsearch:engine-state:v1:mojeek:block", "value", "PX", 1],
  ]);
});
