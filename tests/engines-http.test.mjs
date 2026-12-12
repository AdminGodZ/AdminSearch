import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { engineFetch, resetEngineClient } from "../src/server/engines/http.ts";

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
test.beforeEach(() => {
  requests.length = 0;
  resetEngineClient("duckduckgo");
});

test("redirects rebuild cookies from the jar on every hop", async () => {
  const response = await engineFetch("duckduckgo", {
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

test("307 keeps the method and body", async () => {
  const response = await engineFetch("duckduckgo", {
    method: "POST",
    url: `${origin}/keep-post`,
    form: { q: "rust" },
  });

  assert.equal(response.body, "POST /echo");
  assert.equal(requests[1].body, "q=rust");
});

test("redirect loops stop with an error", async () => {
  await assert.rejects(
    engineFetch("duckduckgo", { method: "GET", url: `${origin}/loop` }),
    /too many redirects/,
  );
  assert.equal(requests.length, 6);
});
