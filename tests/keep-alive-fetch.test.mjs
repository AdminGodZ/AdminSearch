import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { setTimeout } from "node:timers/promises";

import { keepAliveFetch } from "../src/server/keep-alive-fetch.ts";

test("a connection survives a pause, and redirects are not followed", async (t) => {
  let connections = 0;
  const requests = [];
  const server = createServer((request, response) => {
    requests.push([request.method, request.url, request.headers.cookie]);
    if (request.url === "/moved") {
      response.writeHead(302, { location: "/secret" });
    } else {
      response.setHeader("set-cookie", "id=1");
    }
    response.end(request.url);
  });
  // The client alone decides how long a connection stays open.
  server.keepAliveTimeout = 0;
  server.on("connection", () => {
    connections += 1;
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const get = (path, init) =>
    keepAliveFetch(
      new URL(path, `http://127.0.0.1:${server.address().port}`),
      init,
    );

  assert.equal(await (await get("/first")).text(), "/first");
  // The connection is free again a moment after the answer was read.
  await setTimeout(20);
  const moved = await get("/moved");
  assert.equal(moved.status, 302);
  assert.equal(moved.headers.get("location"), "/secret");
  assert.equal(await moved.text(), "/moved");
  // Node's own fetch would have closed it by then.
  await setTimeout(4_500);
  assert.equal(await (await get("/last")).text(), "/last");

  assert.deepEqual(requests, [
    ["GET", "/first", undefined],
    ["GET", "/moved", undefined],
    ["GET", "/last", undefined],
  ]);
  assert.equal(connections, 1);

  await assert.rejects(get("/late", { signal: AbortSignal.abort() }), {
    name: "AbortError",
  });
});
