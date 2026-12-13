// Prints merged results for a query straight from the engines.
//
//   npm run engines -- "rust borrow checker"
//   npm run engines -- "rust" --engines duckduckgo,brave --page 2 --lang de --json

import { parseArgs } from "node:util";

import { getImageSearch, getMetaSearch, isEngineId } from "./index.ts";
import type { EngineId, SafeSearch, TimeRange } from "./types.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    engines: { type: "string" },
    images: { type: "boolean", default: false },
    page: { type: "string", default: "1" },
    lang: { type: "string" },
    safe: { type: "string", default: "1" },
    time: { type: "string" },
    json: { type: "boolean", default: false },
    limit: { type: "string", default: "20" },
  },
});

const query = positionals.join(" ").trim();

if (!query) {
  console.error(
    'usage: npm run engines -- "<query>" [--images] [--engines a,b] [--page n] [--lang de] [--safe 0|1|2] [--time day|week|month|year] [--json]',
  );
  process.exit(2);
}

const engines = values.engines
  ?.split(",")
  .map((value) => value.trim())
  .filter((value): value is EngineId => {
    if (!isEngineId(value)) {
      console.error(`unknown engine: ${value}`);
      process.exit(2);
    }
    return true;
  });

const metasearch = values.images ? getImageSearch() : getMetaSearch();
const result = await metasearch.search(
  {
    query,
    page: Number(values.page) || 1,
    language: values.lang,
    safeSearch: Number(values.safe) as SafeSearch,
    timeRange: values.time as TimeRange | undefined,
  },
  { engines },
);

if (values.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  for (const run of result.engines) {
    const detail =
      run.status === "ok"
        ? `${run.resultCount} results`
        : (run.reason ?? run.status);
    console.log(
      `${run.engine.padEnd(11)} ${run.status.padEnd(11)} ${String(run.latencyMs ?? "-").padStart(5)} ms  ${detail}`,
    );
  }
  console.log(
    `\n${result.results.length} merged results in ${result.tookMs} ms\n`,
  );

  result.results.slice(0, Number(values.limit) || 20).forEach((item, index) => {
    console.log(`${String(index + 1).padStart(2)}. ${item.title}`);
    console.log(`    ${item.url}`);
    if (item.imageUrl) console.log(`    ${item.imageUrl}`);
    console.log(
      `    [${item.engines.join(", ")}] score ${item.score.toFixed(4)}`,
    );
    if (item.snippet) {
      console.log(`    ${item.snippet.slice(0, 160)}`);
    }
  });

  if (result.suggestions.length) {
    console.log(`\nsuggestions: ${result.suggestions.join(" · ")}`);
  }
}

process.exit(result.allFailed ? 1 : 0);
