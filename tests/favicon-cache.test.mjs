import assert from "node:assert/strict";
import test from "node:test";
import {
  getFaviconUrl,
  parseFaviconFile,
} from "../src/features/search/lib/favicon-url.ts";
import {
  createFaviconCache,
  createFaviconHeaders,
  createFaviconResponse,
  fetchFavicon,
  isFaviconResolver,
  isUsableFaviconPayload,
  normalizeFaviconAuthority,
  readFaviconPayload,
  readFilePayload,
} from "../src/features/search/server/favicon-cache.ts";
import { createFaviconService } from "../src/features/search/server/favicon-service.ts";

function faviconPayload(size = 8, contentType = "image/png") {
  return {
    body: new Uint8Array(size),
    contentType,
  };
}

test("favicon downloads enforce the byte limit on the stream and handle read failures", async () => {
  const headers = { "content-type": "image/png" };
  const exact = new Uint8Array(256 * 1024);
  const icon = await readFaviconPayload(
    new Response(exact, { headers }),
    "google",
  );
  assert.equal(icon.body.byteLength, exact.length);
  assert.equal(icon.contentType, "image/png");
  let canceled = false;
  const oversized = new ReadableStream({
    start(controller) {
      controller.enqueue(exact);
      controller.enqueue(new Uint8Array(1));
    },
    cancel() {
      canceled = true;
    },
  });
  assert.equal(
    await readFaviconPayload(new Response(oversized, { headers }), "google"),
    null,
  );
  assert.equal(canceled, true);
  const interrupted = new ReadableStream({
    start(controller) {
      controller.error(new Error("download interrupted"));
    },
  });
  assert.equal(
    await readFaviconPayload(new Response(interrupted, { headers }), "google"),
    undefined,
    "not the same as a site without an icon",
  );
  const small = await readFaviconPayload(
    new Response(new Uint8Array(100), { headers }),
    "google",
  );
  assert.equal(small.body.buffer.byteLength, 100, "holds no larger buffer");
  const placeholder = new Response(new Uint8Array(70), { headers });
  assert.equal(await readFaviconPayload(placeholder, "yandex"), null);
});

test("only files of the wanted type are taken", async () => {
  const read = (type, wanted) =>
    readFilePayload(
      new Response("file", { headers: { "content-type": type } }),
      wanted,
      4,
    );
  const svg = "image/svg+xml; charset=utf-8";
  assert.equal((await read(svg, "image/")).contentType, svg);
  assert.equal((await read("audio/mpeg", "audio/")).contentType, "audio/mpeg");
  assert.equal(await read("text/html", "image/"), undefined);
  assert.equal(await read("image/png", "audio/"), undefined);
});

test("the address of an icon ends like a file and leads back to its site", () => {
  assert.equal(
    getFaviconUrl("www.sbb.ch", "google"),
    "/api/favicon/google/www.sbb.ch.ico",
  );
  for (const hostname of ["xn--zrich-kva.ch", "[2001:db8::1]", "localhost"]) {
    const [, , , resolver, file] = getFaviconUrl(hostname, "kagi").split("/");
    assert.equal(resolver, "kagi");
    assert.equal(
      normalizeFaviconAuthority(parseFaviconFile(decodeURIComponent(file))),
      hostname,
    );
  }
  assert.equal(parseFaviconFile("sbb.ch"), null);
  assert.equal(normalizeFaviconAuthority(parseFaviconFile(".ico")), undefined);
  assert.equal(isFaviconResolver("yandex"), true);
  assert.equal(isFaviconResolver("unsupported"), false);
});

test("a missing icon is remembered for long, a failure is not", async () => {
  const cacheControl = (favicon) =>
    createFaviconResponse(favicon).headers.get("cache-control");
  const found = createFaviconResponse(faviconPayload());
  assert.equal(found.status, 200);
  assert.equal(found.headers.get("content-type"), "image/png");
  assert.match(cacheControl(faviconPayload()), /^public, max-age=604800,/u);
  assert.equal(createFaviconResponse(null).status, 404);
  assert.equal(cacheControl(null), "public, max-age=86400");
  assert.equal(createFaviconResponse(undefined).status, 404);
  assert.equal(cacheControl(undefined), "public, max-age=60");

  const cache = createFaviconCache({
    maxBytes: 1024,
    maxEntries: 4,
    negativeTtlMs: 1_000,
    successTtlMs: 1_000,
  });
  let loads = 0;
  const load = async () => {
    loads += 1;
    return loads === 1 ? undefined : null;
  };
  assert.equal(await cache.getOrLoad("a", load), undefined);
  assert.equal(await cache.getOrLoad("a", load), null);
  assert.equal(await cache.getOrLoad("a", load), null);
  assert.equal(loads, 2);
});

test("favicon inputs retain authority and image content validation", () => {
  assert.equal(normalizeFaviconAuthority(" Example.COM "), "example.com");
  assert.equal(normalizeFaviconAuthority("example.com/path"), undefined);
  assert.equal(normalizeFaviconAuthority("example.com\\path"), undefined);
  assert.equal(normalizeFaviconAuthority(`example.com\n.test`), undefined);
  assert.equal(isUsableFaviconPayload("google", 70), true);
  assert.equal(isUsableFaviconPayload("yandex", 70), false);
  assert.equal(isUsableFaviconPayload("yandex", 71), true);
  assert.equal(isUsableFaviconPayload("kagi", 0), false);
});

test("favicon cache deduplicates in-flight loads and reuses successes", async () => {
  const cache = createFaviconCache({
    maxBytes: 1024,
    maxEntries: 4,
    negativeTtlMs: 100,
    successTtlMs: 1_000,
  });
  let loads = 0;
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const load = async () => {
    loads += 1;
    await pending;
    return faviconPayload();
  };
  const first = cache.getOrLoad("google:example.com", load);
  const second = cache.getOrLoad("google:example.com", load);

  release();

  assert.strictEqual(await first, await second);
  assert.equal(loads, 1);
  assert.strictEqual(
    await cache.getOrLoad("google:example.com", load),
    await first,
  );
  assert.equal(loads, 1);
});

test("favicon cache expires negative entries sooner than successes", async () => {
  let currentTime = 0;
  const cache = createFaviconCache({
    maxBytes: 1024,
    maxEntries: 4,
    negativeTtlMs: 100,
    now: () => currentTime,
    successTtlMs: 1_000,
  });
  let negativeLoads = 0;
  let successLoads = 0;

  await cache.getOrLoad("missing", async () => {
    negativeLoads += 1;
    return null;
  });
  const success = await cache.getOrLoad("present", async () => {
    successLoads += 1;
    return faviconPayload();
  });

  currentTime = 100;

  await cache.getOrLoad("missing", async () => {
    negativeLoads += 1;
    return null;
  });
  assert.strictEqual(
    await cache.getOrLoad("present", async () => {
      successLoads += 1;
      return faviconPayload();
    }),
    success,
  );
  assert.equal(negativeLoads, 2);
  assert.equal(successLoads, 1);
});

test("favicon cache evicts least-recently-used and oversized entries", async () => {
  const cache = createFaviconCache({
    maxBytes: 16,
    maxEntries: 2,
    negativeTtlMs: 100,
    successTtlMs: 1_000,
  });
  const loads = new Map();
  const load = (key, size = 8) =>
    cache.getOrLoad(key, async () => {
      loads.set(key, (loads.get(key) ?? 0) + 1);
      return faviconPayload(size);
    });

  await load("a");
  await load("b");
  await load("a");
  await load("c");
  await load("b");
  await load("oversized", 32);
  await load("oversized", 32);

  assert.equal(loads.get("a"), 1);
  assert.equal(loads.get("b"), 2);
  assert.equal(loads.get("oversized"), 2);
});

test("favicon authorities must be bare hostnames", () => {
  assert.equal(
    normalizeFaviconAuthority("sub.example.co.uk"),
    "sub.example.co.uk",
  );
  assert.equal(normalizeFaviconAuthority("[::1]"), "[::1]");
  assert.equal(normalizeFaviconAuthority("my_blog.test"), "my_blog.test");
  assert.equal(normalizeFaviconAuthority("example.com&size=999"), undefined);
  assert.equal(normalizeFaviconAuthority("example.com:8080"), undefined);
  assert.equal(normalizeFaviconAuthority("user@example.com"), undefined);
  assert.equal(normalizeFaviconAuthority("exa%41mple.com"), undefined);
  assert.equal(normalizeFaviconAuthority(""), undefined);
  assert.equal(normalizeFaviconAuthority(null), undefined);
});

function createFetcher(responses) {
  const requested = [];
  return {
    requested,
    fetcher: async (url) => {
      requested.push(url.href);
      const respond = responses[url.href];
      assert.ok(respond, `unexpected request to ${url.href}`);
      return respond();
    },
  };
}

const redirectTo = (location) => () =>
  new Response(null, { status: 302, headers: { location } });
const icon = () =>
  new Response(new Uint8Array(100), {
    headers: { "content-type": "image/png" },
  });

test("a favicon service cannot redirect the server to another host", async () => {
  const start = "https://icons.duckduckgo.com/ip2/example.com.ico";
  for (const location of [
    "http://127.0.0.1:8080/admin",
    "http://169.254.169.254/latest/meta-data/",
    "https://internal.example/icon.png",
    "https://notduckduckgo.com/icon.png",
    "http://icons.duckduckgo.com/ip2/example.com.ico",
    "https://icons.duckduckgo.com:8443/icon.png",
    "https://user:secret@icons.duckduckgo.com/icon.png",
    "file:///etc/passwd",
    "https://",
  ]) {
    const { fetcher, requested } = createFetcher({
      [start]: redirectTo(location),
    });
    assert.equal(
      await fetchFavicon("example.com", "duckduckgo", fetcher),
      null,
      location,
    );
    assert.deepEqual(requested, [start], location);
  }
});

test("redirects within a favicon service are followed a few times", async () => {
  const start = "https://icons.duckduckgo.com/ip2/example.com.ico";
  const moved = "https://external.duckduckgo.com/icon.png";
  const working = createFetcher({ [start]: redirectTo(moved), [moved]: icon });
  const payload = await fetchFavicon(
    "example.com",
    "duckduckgo",
    working.fetcher,
  );
  assert.equal(payload.contentType, "image/png");
  assert.deepEqual(working.requested, [start, moved]);

  const loop = createFetcher({ [start]: redirectTo(start) });
  assert.equal(
    await fetchFavicon("example.com", "duckduckgo", loop.fetcher),
    null,
  );
  assert.equal(loop.requested.length, 4);
});

test("no answer from the service does not mean that a site has no icon", async () => {
  const ask = (respond) => fetchFavicon("example.com", "google", respond);
  assert.equal(
    await ask(async () => {
      throw new TypeError("fetch failed");
    }),
    undefined,
  );
  for (const status of [403, 429, 500, 503]) {
    assert.equal(
      await ask(async () => new Response("busy", { status })),
      undefined,
    );
  }
  assert.equal(
    await ask(async () => new Response("no icon", { status: 404 })),
    null,
  );
});

test("an icon opened as a page is downloaded instead of run", () => {
  const headers = createFaviconHeaders("image/svg+xml");
  assert.equal(headers["content-type"], "image/svg+xml");
  assert.equal(headers["content-disposition"], "attachment");
});

test("icons of results are loaded ahead, once per site", async () => {
  const requested = [];
  const { loadFavicon, preloadFavicons } = createFaviconService(async (url) => {
    requested.push(new URL(url.searchParams.get("url")).hostname);
    return icon();
  });

  preloadFavicons(
    [
      "https://www.sbb.ch/de",
      "https://www.sbb.ch/en",
      "not an address",
      "https://example.org/",
    ],
    "google",
  );
  preloadFavicons(["https://example.net/"], "unsupported");
  assert.equal(
    (await loadFavicon("google", "www.sbb.ch")).contentType,
    "image/png",
  );
  assert.deepEqual(requested, ["www.sbb.ch", "example.org"]);

  const many = Array.from({ length: 50 }, (_, i) => `https://${i}.example/`);
  preloadFavicons(many, "google");
  assert.equal(requested.length, 2 + 20);
});
