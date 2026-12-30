import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { mergeSearchResponses } from "../src/features/search/lib/response.ts";
import { resetBrowserLaneAvailability } from "../src/server/engines/browser.ts";
import {
  braveImages,
  duckduckgoImages,
  mojeekImages,
  startpageImages,
} from "../src/server/engines/images.ts";
import {
  ENGINE_IDS,
  getImageSearch,
  getMetaSearch,
  getSearchEngines,
} from "../src/server/engines/index.ts";
import { mergeRankedLists } from "../src/server/engines/merge.ts";
import { MetaSearch } from "../src/server/engines/metasearch.ts";
import { duckduckgoNews } from "../src/server/engines/news.ts";
import { getBundledEngineSelectors } from "../src/server/engines/selectors.ts";
import { EngineParseError } from "../src/server/engines/types.ts";
import { braveVideos, duckduckgoVideos } from "../src/server/engines/videos.ts";

// These tests cover the plain HTTP path, whatever the machine has installed.
resetBrowserLaneAvailability(false);

const query = { query: "fable 5.2", page: 1, safeSearch: 2, language: "de" };
const source = "https://example.org/article";
const url = "https://example.org/cover.jpg";
const thumb = "https://example.org/thumbnail.jpg";
function ctx(engine) {
  return {
    session: engine.createSession(),
    selectors: getBundledEngineSelectors(engine.id),
  };
}

test("each tab has its native providers and independent health", () => {
  assert.notEqual(getImageSearch().health, getMetaSearch().health);
  const tabs = ["all", "images", "videos", "news"];
  assert.deepEqual(ENGINE_IDS, [
    "duckduckgo",
    "brave",
    "startpage",
    "mojeek",
    "bing",
  ]);
  for (const tab of tabs)
    assert.deepEqual(
      getSearchEngines(tab).engineIds,
      // Mojeek has no video search.
      ENGINE_IDS.filter((id) => tab !== "videos" || id !== "mojeek"),
    );
  assert.equal(
    new Set(tabs.map((tab) => getSearchEngines(tab).health)).size,
    4,
  );
});

test("image request builders carry the query, safe search and supported pagination", () => {
  const brave = braveImages.buildRequest(query, ctx(braveImages));
  assert.equal(new URL(brave.url).pathname, "/images");
  assert.equal(brave.cookies.safesearch, "strict");
  const sp = startpageImages.buildRequest(
    { ...query, page: 2 },
    ctx(startpageImages),
  );
  assert.equal(sp.form.cat, "images");
  assert.equal(sp.form.page, "2");
  assert.equal(sp.form.query, query.query);
  const mojeek = new URL(
    mojeekImages.buildRequest(query, ctx(mojeekImages)).url,
  );
  assert.equal(mojeek.searchParams.get("fmt"), "images");
  assert.equal(mojeek.searchParams.get("safe"), "1");
});

test("DuckDuckGo parses image JSON, reuses query tokens and reports challenges", async () => {
  const engine = duckduckgoImages;
  const context = ctx(engine);
  let calls = 0;
  const load = async () => {
    calls++;
    return {
      status: 200,
      url: "https://duckduckgo.com/",
      body: 'vqd="4-test"',
    };
  };
  await engine.prepare(query, context, load);
  await engine.prepare({ ...query, page: 2 }, context, load);
  const request = engine.buildRequest({ ...query, page: 2 }, context);
  assert.equal(calls, 1);
  assert.equal(new URL(request.url).searchParams.get("s"), "100");
  assert.equal(new URL(request.url).searchParams.get("p"), "1");
  const data = engine.parse(
    JSON.stringify({
      results: [
        {
          url: source,
          title: "Fable",
          image: url,
          thumbnail: thumb,
          width: 120,
          height: 90,
        },
        { url: source, image: "javascript:bad" },
      ],
      next: "/i.js?next",
    }),
  );
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].imageUrl, url);
  assert.equal(data.hasMore, true);
  assert.equal(
    engine.detectBlock({ status: 202, url: request.url, body: "" }).kind,
    "captcha",
  );
  assert.equal(engine.parse('{"results":[]}').results.length, 0);
});

test("Brave extracts literal fields without executing scripts and honors strict filtering", () => {
  const row = `{title:"Fable \\"5.2\\"",url:"${source}",family_friendly:true,thumbnail:{src:"${thumb}"},properties:{url:"${url}",height:90,width:120,format:null}}`;
  const body = `response:{type:"images",query:{},results:[${row},${row.replace("true", "false")}]},blurImages:false`;
  const data = braveImages.parse(body, query);
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].title, 'Fable "5.2"');
  assert.equal(data.results[0].thumbnailUrl, thumb);
  assert.equal(data.results[0].url, source);
  assert.equal(data.results[0].resolution, "120 × 90");
  assert.equal(data.hasMore, false);
});

test("Brave images are read whatever fields Brave adds or moves", () => {
  // The order of December 2026, with a field in front of the title.
  const row = (n) =>
    `{publisher_flags:null,title:"Photo ${n}",url:"${source}?p=${n}",page_age:null,family_friendly:true,bo_debug:{},thumbnail:{src:"${thumb}",height:336,width:500,original:"${url}"},properties:{url:"${url}?p=${n}",resized:"${thumb}",height:403,width:600,format:null},meta_url:{favicon:l,path:"› photos  › },{title:"}}`;
  const moved = `{properties:{width:600,height:403,url:"${url}?p=3"},thumbnail:{src:"${thumb}"},url:"${source}?p=3",added:[void 0,{title:"no"}],title:"Photo 3",family_friendly:true}`;
  const body = `<script>data:{response:{query:{original:"q"},results:[${row(1)},${row(2)},${moved}],type:"images"},blurImages:false}</script>`;
  const { results } = braveImages.parse(body, { ...query, safeSearch: 2 });
  assert.deepEqual(
    results.map(({ title, url, imageUrl, thumbnailUrl, resolution }) => [
      title,
      url,
      imageUrl,
      thumbnailUrl,
      resolution,
    ]),
    [1, 2, 3].map((n) => [
      `Photo ${n}`,
      `${source}?p=${n}`,
      `${url}?p=${n}`,
      thumb,
      "600 × 403",
    ]),
  );
});

test("Brave images whose address is written elsewhere on the page are kept", () => {
  const row = (n, address) =>
    `{publisher_flags:null,title:"Photo ${n}",url:"${source}?p=${n}",family_friendly:c,thumbnail:{src:"${thumb}"},properties:{url:${address},height:403,width:600}}`;
  const response = `{type:"images",query:{},results:[${row(1, "a")},${row(2, "$")},${row(3, "missing")}]}`;
  // Another function comes first and uses the same names for other values.
  const html = `<script>data:[(function(a,$){return {other:a}}("no","no")),(function(a,$,c){return {data:{body:{response:${response},blurImages:false}}}}("${url}?p=1","${url}?p=2",true))]</script>`;
  assert.deepEqual(
    braveImages
      .parse(html, { ...query, safeSearch: 2 })
      .results.map(({ imageUrl }) => imageUrl),
    [`${url}?p=1`, `${url}?p=2`],
  );
});

test("a Brave page left empty by strict filtering is not a parser failure", () => {
  const row = `{title:"T",url:"${source}",family_friendly:false,thumbnail:{src:"${thumb}"},properties:{url:"${url}",height:90,width:120,format:null}}`;
  const body = (rows) =>
    `response:{type:"images",query:{},results:[${rows}]},blurImages:false`;
  assert.deepEqual(braveImages.parse(body(row), query), {
    results: [],
    suggestions: [],
    hasMore: false,
  });
  // Unusable rows are still a failure, filtered or not.
  for (const safeSearch of [1, 2])
    assert.throws(
      () =>
        braveImages.parse(
          body(
            row.replace("false", "true").replace(source, "javascript:alert(1)"),
          ),
          { ...query, safeSearch },
        ),
      EngineParseError,
    );
});

test("image challenges are recognized like on the other tabs, whatever their status", () => {
  const body = (file) =>
    readFileSync(
      new URL(`./fixtures/engines/${file}`, import.meta.url),
      "utf8",
    );
  for (const [engine, file, address] of [
    [
      braveImages,
      "brave/captcha-429.html",
      "https://search.brave.com/images?q=x",
    ],
    [
      duckduckgoImages,
      "duckduckgo/challenge-202.html",
      "https://duckduckgo.com/i.js?q=x",
    ],
  ])
    for (const status of [200, engine === braveImages ? 429 : 202])
      assert.equal(
        engine.detectBlock(
          {
            status,
            url: address,
            body: body(file),
            headers: new Headers(),
          },
          ctx(engine),
        )?.kind,
        "captcha",
        `${engine.id} ${status}`,
      );
});

test("a long image title is never cut inside an emoji", () => {
  const { results } = duckduckgoImages.parse(
    JSON.stringify({
      results: [{ url: source, image: url, title: `${"a".repeat(398)}🦀🦀` }],
    }),
  );
  assert.equal(results[0].title, `${"a".repeat(398)}…`);
});

test("Startpage reads only image sections and preserves the next page and thumbnail", () => {
  const image = {
    rawImageUrl: url,
    altClickUrl: source,
    thumbnailUrl: "/thumb.jpg",
    title: "Test",
  };
  const presenter = {
    regions: {
      mainline: [
        { display_type: "product_ads-bing-top", results: [image] },
        { display_type: "aylf-bing-images", results: [{ query: "Related" }] },
        { display_type: "images-bing", results: [image] },
      ],
    },
    pagination: { current: 1, pages: [{ number: 2 }] },
  };
  const html = `React.createElement(UIStartpage.AppSerpImages, ${JSON.stringify({ render: { presenter } })})\n`;
  const data = startpageImages.parse(html);
  assert.equal(data.results.length, 1);
  assert.equal(
    data.results[0].thumbnailUrl,
    "https://www.startpage.com/thumb.jpg",
  );
  assert.deepEqual(data.suggestions, ["Related"]);
  assert.equal(data.hasMore, true);
});

test("Mojeek keeps the source and resolves relative previews, rejecting invalid schemes", () => {
  const html = `<div class="images" id="results"><div class="image"><a href="${source}" data-title="A &amp; B" data-largesrc="/image?large"><img src="/small"></a><a href="javascript:bad"><img src="/small"></a></div></div>`;
  const data = mojeekImages.parse(html);
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].title, "A & B");
  assert.equal(data.results[0].imageUrl, "https://www.mojeek.com/image?large");
  assert.equal(data.results[0].thumbnailUrl, "https://www.mojeek.com/small");
});

test("markup drift is never cached as a successful empty image page", () => {
  for (const engine of [
    braveImages,
    duckduckgoImages,
    mojeekImages,
    startpageImages,
  ]) {
    assert.throws(
      () => engine.parse("<html>Unknown</html>", query, ctx(engine)),
      EngineParseError,
    );
  }
});

test("multiple photos in one article survive rank fusion and browser pagination", () => {
  const photos = [url, thumb].map((imageUrl, i) => ({
    kind: "image",
    url: source,
    imageUrl,
    title: `Photo ${i}`,
  }));
  const merged = mergeRankedLists([
    { engine: "brave", weight: 1, results: photos },
    { engine: "startpage", weight: 1, results: [photos[0]] },
  ]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].engines, ["brave", "startpage"]);
  assert.equal(
    mergeSearchResponses({ results: [photos[0]] }, { results: photos }).results
      .length,
    2,
  );
});

test("only selected native providers are used, including failures and stale settings", async (t) => {
  const root = new URL("../src/", import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only")
        return { shortCircuit: true, url: "data:text/javascript,export{}" };
      if (specifier === "@/server/engines")
        return next(new URL("server/engines/index.ts", root).href, context);
      if (specifier.startsWith("@/"))
        return next(new URL(`${specifier.slice(2)}.ts`, root).href, context);
      if (
        specifier.startsWith("./") &&
        !specifier.endsWith(".ts") &&
        context.parentURL?.startsWith(root.href)
      )
        return next(`${specifier}.ts`, context);
      return next(specifier, context);
    },
  });
  const registries = globalThis[Symbol.for("adminsearch.registries")];
  const original = registries.images;
  const env = { ...process.env };
  t.after(() => {
    hooks.deregister();
    registries.images = original;
    for (const k of ["RATE_LIMIT_REDIS_URL", "SEARCH_CONTINUATION_REDIS_URL"]) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  });
  delete process.env.RATE_LIMIT_REDIS_URL;
  delete process.env.SEARCH_CONTINUATION_REDIS_URL;
  const mock = t.mock.method(globalThis, "fetch", async () => {
    throw Error("Unexpected outgoing request");
  });
  const { fetchNativeResults } = await import(
    "../src/features/search/server/native-search.ts"
  );
  const calls = [];
  registries.images = new MetaSearch({
    engines: [braveImages, mojeekImages],
    fetch: async (id, request) => {
      calls.push(id);
      if (id === "brave") return { status: 429, url: request.url, body: "" };
      const cards = ["a", "b", "c"]
        .map(
          (name) =>
            `<div class="image"><a href="${source}" data-title="${name}"><img src="/${name}.png"></a></div>`,
        )
        .join("");
      return {
        status: 200,
        url: request.url,
        body: `<div id="results" class="images">${cards}</div>`,
      };
    },
  });
  const request = { tab: "images", q: "fable 5.2", page: 1 };
  const options = {
    enabledEngines: ["brave", "mojeek"],
    resultsPerPage: 2,
  };
  const first = await fetchNativeResults(request, options);
  assert.equal(first.results.length, 2);
  assert.deepEqual(first.providerFailures, [
    { engine: "brave", reason: "blocked (rate-limited)" },
  ]);
  assert.ok(first.nextPageCursor);
  const next = await fetchNativeResults(
    { ...request, page: 2, cursor: first.nextPageCursor },
    options,
  );
  assert.equal(next.results.length, 1);
  assert.equal(next.results[0].imageUrl, "https://www.mojeek.com/c.png");
  assert.equal(next.hasMore, false);
  for (const enabledEngines of [[], ["google images"], ["brave"]]) {
    const empty = await fetchNativeResults(request, {
      enabledEngines,
      resultsPerPage: 2,
    });
    assert.equal(empty.results.length, 0);
    assert.equal(empty.hasMore, false);
  }
  assert.deepEqual(calls.sort(), ["brave", "mojeek"]);
  assert.equal(mock.mock.callCount(), 0);
});

test("bangs are quoted on every image, video and news request", async () => {
  // Unquoted, the engines answer with a redirect to the other site.
  const bang = { ...query, query: "!w rust" };

  for (const engine of [
    braveImages,
    braveVideos,
    duckduckgoImages,
    duckduckgoVideos,
    duckduckgoNews,
  ]) {
    const context = ctx(engine);
    const urls = [];
    await engine.prepare?.(bang, context, async (request) => {
      urls.push(request.url);
      return { status: 200, url: request.url, body: 'vqd="4-test"' };
    });
    urls.push(engine.buildRequest(bang, context).url);

    for (const url of urls) {
      assert.equal(
        new URL(url).searchParams.get("q"),
        "'!w' rust",
        engine.displayName,
      );
    }
  }
});
