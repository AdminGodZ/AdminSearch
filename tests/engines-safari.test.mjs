import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { engineFetch } from "../src/server/engines/http.ts";
import { safariConfig, safariFetch } from "../src/server/engines/safari.ts";

// A stand-in program answers every request; nothing reaches the internet.
// It starts through a wrapper because it gets no PATH to find Node with.
const directory = mkdtempSync(join(tmpdir(), "adminsearch-fake-curl-"));
const executable = join(directory, "curl");
const standIn = fileURLToPath(
  new URL("./fixtures/fake-curl.mjs", import.meta.url),
);
writeFileSync(
  executable,
  `#!/bin/sh\nexec "${process.execPath}" "${standIn}" "$@"\n`,
  { mode: 0o755 },
);
test.after(() => rmSync(directory, { recursive: true, force: true }));

const config = { executable, profile: "safari270" };
const ORIGIN = "https://engine.example";

function request(path, overrides = {}) {
  return safariFetch(config, {
    url: ORIGIN + path,
    headers: {},
    cookies: "",
    timeoutMs: 5_000,
    maxBytes: 1024 * 1024,
    ...overrides,
  });
}

test("safari requests need the program to be installed", () => {
  assert.equal(safariConfig({}), undefined);
  assert.equal(safariConfig({ ENGINE_CURL_PATH: " " }), undefined);
  assert.equal(safariConfig({ ENGINE_CURL_PATH: "/nowhere/curl" }), undefined);
  assert.deepEqual(safariConfig({ ENGINE_CURL_PATH: executable }), config);
  assert.deepEqual(
    safariConfig({
      ENGINE_CURL_PATH: executable,
      ENGINE_CURL_PROFILE: "safari280",
    }),
    { executable, profile: "safari280" },
  );
});

test("safari requests keep address, cookies and settings to themselves", async () => {
  const response = await request("/echo?q=caf%C3%A9", {
    headers: { "accept-language": 'de; x="\\"' },
    cookies: "a=1; b=2",
  });
  const { args, config: input, env } = JSON.parse(response.body.toString());

  assert.equal(response.status, 200);
  // Only settings that are the same for every request are on the command line.
  assert.equal(args[0], "--disable");
  assert.equal(args[args.indexOf("--impersonate") + 1], "safari270");
  assert.ok(args.includes("--http3-only"));
  assert.equal(args[args.indexOf("--proto") + 1], "=https");
  assert.doesNotMatch(args.join(" "), /engine\.example|a=1/u);
  assert.equal(
    input,
    [
      'url = "https://engine.example/echo?q=caf%C3%A9"',
      'header = "accept-language: de; x=\\"\\\\\\""',
      'cookie = "a=1; b=2"',
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    env.filter((name) => /REDIS|ENGINE|HOME/u.test(name)),
    [],
  );
});

test("safari requests can send a form, and over HTTP/2", async () => {
  const response = await request("/echo", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "q=caf%C3%A9&b=",
    http2: true,
  });
  const { args, config: input } = JSON.parse(response.body.toString());

  assert.ok(!args.includes("--http3-only"));
  assert.doesNotMatch(args.join(" "), /caf/u);
  assert.match(input, /^data-raw = "q=caf%C3%A9&b="$/mu);
});

test("safari requests refuse values that would add another option", () => {
  assert.throws(
    () => request("/echo", { cookies: 'a=1"\noutput = "/tmp/x' }),
    TypeError,
  );
});

test("safari responses: interim answers, cookies and text", async () => {
  const { status, headers, body } = await request("/cookies");

  assert.equal(status, 200);
  assert.equal(headers.get("link"), null);
  assert.deepEqual(headers.getSetCookie(), ["a=1; Path=/", "b=2; Path=/"]);
  assert.equal(body.toString("utf8"), "Grüezi");
});

test("safari requests end as soon as the awaited part has arrived", async () => {
  const { body } = await request("/held-open", { until: 'id="b_context"' });

  assert.match(body.toString(), /^<li>result<\/li><ol id="b_context">/u);
});

test("safari requests fail on errors, aborts and oversized pages", async () => {
  await assert.rejects(request("/unreachable"), /curl ended with code 28/u);
  await assert.rejects(request("/huge"), { name: "ResponseTooLargeError" });
  await assert.rejects(
    request("/silent", { signal: AbortSignal.timeout(50) }),
    { name: "TimeoutError" },
  );
  assert.throws(() => request("/echo", { signal: AbortSignal.abort() }), {
    name: "AbortError",
  });
  await assert.rejects(
    safariFetch(
      { ...config, executable: "/nowhere/curl" },
      {
        url: ORIGIN,
        headers: {},
        cookies: "",
        timeoutMs: 1_000,
        maxBytes: 1_000,
      },
    ),
    { code: "ENOENT" },
  );
});

test("engine requests as Safari share the engine's cookies", async (t) => {
  process.env.ENGINE_CURL_PATH = executable;
  t.after(() => {
    delete process.env.ENGINE_CURL_PATH;
  });
  const get = (path, extra) =>
    engineFetch("engine-safari", {
      method: "GET",
      url: ORIGIN + path,
      safari: {},
      ...extra,
    });

  assert.equal((await get("/cookies")).body, "Grüezi");

  // A redirect is followed like any other, with the cookies of the jar.
  const { url, body } = await get("/redirect", { cookies: { b: "own" } });
  const { config: input } = JSON.parse(body);

  assert.equal(url, `${ORIGIN}/echo`);
  assert.match(input, /^header = "accept-language: en-US,en;q=0\.9"$/mu);
  assert.match(input, /^cookie = "a=1; b=own"$/mu);
});

test("engine forms are sent as Safari, without them after a redirect", async (t) => {
  process.env.ENGINE_CURL_PATH = executable;
  t.after(() => {
    delete process.env.ENGINE_CURL_PATH;
  });
  const post = async (path) => {
    const { body } = await engineFetch("engine-safari-form", {
      method: "POST",
      url: ORIGIN + path,
      form: { q: "a b" },
      safari: { http2: true },
    });
    return JSON.parse(body).config;
  };
  const input = await post("/echo");

  assert.match(input, /^data-raw = "q=a\+b"$/mu);
  assert.match(
    input,
    /^header = "content-type: application\/x-www-form-urlencoded"$/mu,
  );
  // As in a browser, a redirect is then opened without the form.
  assert.doesNotMatch(await post("/redirect"), /data-raw|content-type/u);
});
