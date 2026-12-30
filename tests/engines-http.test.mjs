import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { gzipSync } from "node:zlib";

import {
  engineFetch,
  resolveRedirect,
  SCRIPT_REQUEST_HEADERS,
} from "../src/server/engines/http.ts";

// A local server only; these tests never reach the internet.
const requests = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    requests.push({
      url: req.url,
      method: req.method,
      cookie: req.headers.cookie ?? null,
      headers: req.headers,
      body,
    });

    if (req.url === "/login") {
      res.writeHead(302, {
        location: "/after-login",
        "set-cookie": "session=abc; Path=/",
      });
      return res.end();
    }

    if (req.url === "/loop") {
      res.writeHead(302, { location: "/loop" });
      return res.end();
    }

    if (req.url === "/offsite") {
      res.writeHead(307, { location: "https://elsewhere.example/steal" });
      return res.end();
    }

    if (req.url === "/huge") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("x".repeat(3 * 1024 * 1024));
      res.end("y".repeat(2 * 1024 * 1024));
      return;
    }

    if (req.url === "/gzip-umlauts") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-encoding": "gzip",
      });
      return res.end(gzipSync(Buffer.from("Käsespätzle ü", "utf8")));
    }

    if (req.url.startsWith("/cookie/")) {
      res.writeHead(200, {
        "set-cookie": `c${req.url.slice(8)}=${"v".repeat(60)}; Path=/`,
      });
      return res.end();
    }

    if (req.url === "/oversized-cookie") {
      res.writeHead(200, {
        "set-cookie": [`big=${"v".repeat(5_000)}; Path=/`, "small=1; Path=/"],
      });
      return res.end();
    }

    if (req.url === "/keep-post") {
      res.writeHead(307, { location: "/echo" });
      return res.end();
    }

    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`${req.method} ${req.url}`);
  });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

test.after(() => server.close());
// Every test gets an engine of its own and with it an empty cookie jar.
let engine;
let engines = 0;
test.beforeEach(() => {
  requests.length = 0;
  engines += 1;
  engine = `engine-${engines}`;
});

test("redirects rebuild cookies from the jar on every hop", async () => {
  const response = await engineFetch(engine, {
    method: "POST",
    url: `${origin}/login`,
    form: { q: "rust" },
    cookies: { preferences: "dark" },
  });

  assert.equal(response.status, 200);
  assert.equal(response.url, `${origin}/after-login`);
  assert.equal(response.body, "GET /after-login", "302 after POST becomes GET");
  assert.deepEqual(
    requests.map((request) => [request.method, request.url, request.cookie]),
    [
      ["POST", "/login", "preferences=dark"],
      ["GET", "/after-login", "session=abc; preferences=dark"],
    ],
  );
  assert.equal(requests[0].body, "q=rust");
  assert.equal(requests[1].body, "");
});

test("keepRedirect returns the redirect and keeps its cookies", async () => {
  const response = await engineFetch(engine, {
    method: "GET",
    url: `${origin}/login`,
    keepRedirect: true,
  });

  assert.equal(response.status, 302);
  assert.equal(requests.length, 1);
  await engineFetch(engine, { method: "GET", url: `${origin}/echo` });
  assert.equal(requests[1].cookie, "session=abc");
});

test("a script's request has none of the headers of opening a page", async () => {
  const get = (headers) =>
    engineFetch(engine, { method: "GET", url: `${origin}/echo`, headers });
  await get();
  await get(SCRIPT_REQUEST_HEADERS);

  // Brave and DuckDuckGo refuse requests that mix the two.
  const [page, script] = requests.map(({ headers }) => headers);
  assert.equal(page["sec-fetch-dest"], "document");
  assert.equal(page["sec-fetch-user"], "?1");
  assert.equal(page["upgrade-insecure-requests"], "1");
  assert.equal(script["sec-fetch-dest"], "empty");
  assert.equal(script["sec-fetch-mode"], "cors");
  assert.equal(script["sec-fetch-user"], undefined);
  assert.equal(script["upgrade-insecure-requests"], undefined);
  assert.equal(script["user-agent"], page["user-agent"]);
});

test("a page that was opened from a link says so", async () => {
  const site = async (headers) => {
    await engineFetch(engine, {
      method: "GET",
      url: `${origin}/echo`,
      headers,
    });
    return requests.at(-1).headers["sec-fetch-site"];
  };

  assert.equal(await site(), "none");
  assert.equal(await site({ referer: `${origin}/` }), "same-origin");
  assert.equal(await site({ referer: "https://example.com/" }), "cross-site");
  assert.equal(
    await site({ referer: `${origin}/`, "sec-fetch-site": "same-site" }),
    "same-site",
    "an engine can still set it",
  );
});

test("307 keeps the method and body", async () => {
  const response = await engineFetch(engine, {
    method: "POST",
    url: `${origin}/keep-post`,
    form: { q: "rust" },
  });

  assert.equal(response.body, "POST /echo");
  assert.equal(requests[1].body, "q=rust");
});

test("the admission check runs before every hop and can stop a redirect", async () => {
  let checks = 0;
  await assert.rejects(
    engineFetch(
      engine,
      { method: "GET", url: `${origin}/login` },
      {
        checkAdmission: () => {
          checks += 1;
          if (checks > 1) throw new Error("suspended");
        },
      },
    ),
    /suspended/,
  );
  assert.equal(checks, 2);
  assert.deepEqual(
    requests.map(({ url }) => url),
    ["/login"],
    "the redirect target is never requested",
  );
});

test("redirect loops stop with an error", async () => {
  await assert.rejects(
    engineFetch(engine, { method: "GET", url: `${origin}/loop` }),
    /too many redirects/,
  );
  assert.equal(requests.length, 6);
});

test("redirects to another site are returned, not followed", async () => {
  const response = await engineFetch(engine, {
    method: "POST",
    url: `${origin}/offsite`,
    form: { q: "secret query" },
  });

  assert.equal(response.status, 307);
  assert.equal(response.url, `${origin}/offsite`);
  assert.equal(
    response.headers.get("location"),
    "https://elsewhere.example/steal",
  );
  assert.equal(requests.length, 1);
});

test("resolveRedirect allows same-site https hops only", () => {
  assert.equal(
    resolveRedirect("https://search.brave.com/a", "https://brave.com/b"),
    "https://brave.com/b",
  );
  assert.equal(
    resolveRedirect("https://www.startpage.com/sp/search", "/sp/captcha"),
    "https://www.startpage.com/sp/captcha",
  );
  assert.equal(
    resolveRedirect("https://www.startpage.com/", "http://www.startpage.com/"),
    undefined,
    "no https downgrade",
  );
  assert.equal(
    resolveRedirect("https://www.mojeek.com/", "https://evil.example/"),
    undefined,
  );
  assert.equal(
    resolveRedirect("https://www.mojeek.com/", "//evil.example/x"),
    undefined,
  );
  assert.equal(
    resolveRedirect("https://www.mojeek.com/", "javascript:alert(1)"),
    undefined,
  );
});

test("bodies over the byte limit are rejected while streaming", async () => {
  await assert.rejects(
    engineFetch(engine, { method: "GET", url: `${origin}/huge` }),
    { name: "ResponseTooLargeError" },
  );
});

test("compressed multibyte bodies are decoded", async () => {
  const response = await engineFetch(engine, {
    method: "GET",
    url: `${origin}/gzip-umlauts`,
  });

  assert.equal(response.body, "Käsespätzle ü");
});

test("a site that keeps setting new cookies cannot fill the jar", async () => {
  const get = (path) =>
    engineFetch(engine, { method: "GET", url: `${origin}${path}` });

  // Without a limit the header outgrows what servers accept (Node: 16 KB)
  // and every later request of the process is refused.
  for (let index = 0; index < 300; index += 1) {
    assert.equal((await get(`/cookie/${index}`)).status, 200, `at ${index}`);
  }

  await get("/echo");
  const names = requests
    .at(-1)
    .cookie.split("; ")
    .map((c) => c.split("=")[0]);
  assert.equal(names.length, 50);
  assert.ok(names.includes("c299"), "the newest cookies stay");
  assert.ok(!names.includes("c0"), "the oldest go first");
});

test("a cookie larger than browsers store is dropped", async () => {
  await engineFetch(engine, {
    method: "GET",
    url: `${origin}/oversized-cookie`,
  });
  await engineFetch(engine, { method: "GET", url: `${origin}/echo` });

  assert.equal(requests.at(-1).cookie, "small=1");
});

test("every copy of the module shares one cookie jar per engine", async () => {
  // The app can load the engine modules more than once (route bundles).
  const first = await import("../src/server/engines/http.ts?graph=first");
  const second = await import("../src/server/engines/http.ts?graph=second");
  assert.notEqual(first.exportEngineCookies, second.exportEngineCookies);

  const cookie = {
    key: "chllg",
    value: "shared",
    domain: "www.mojeek.com",
    path: "/",
    expires: new Date(Date.now() + 86_400_000).toISOString(),
    hostOnly: true,
  };
  assert.equal(
    await first.importEngineCookies("mojeek", [cookie], ["chllg"]),
    1,
  );
  const seen = await second.exportEngineCookies("mojeek", ["chllg"]);
  assert.deepEqual(
    seen.map(({ value }) => value),
    ["shared"],
  );
});
