// Result selectors live in JSON config, not code, because engines change
// their markup often. The bundled defaults are in ./config/<engine>.json.
// Setting ENGINE_SELECTORS_DIR to a directory with <engine>.json files
// overrides them at runtime; those files are watched and hot-reloaded, so a
// broken parser on a running instance is fixed by editing a file.

import { readFileSync, watch } from "node:fs";
import path from "node:path";
import { compile } from "css-select";
import { z } from "zod";

import { ENGINE_IDS } from "../../lib/search-providers.ts";
import bingDefaults from "./config/bing.json" with { type: "json" };
import braveDefaults from "./config/brave.json" with { type: "json" };
import duckduckgoDefaults from "./config/duckduckgo.json" with { type: "json" };
import googleDefaults from "./config/google.json" with { type: "json" };
import startpageDefaults from "./config/startpage.json" with { type: "json" };
import type { EngineId } from "./types.ts";

const selectorList = z.union([
  z.string().trim().min(1),
  z.array(z.string().trim().min(1)).min(1),
]);

/**
 * How to read one value out of a result block. `selector` may be a list of
 * fallbacks: the first selector that yields a non-empty value wins. Without
 * `attr` the element's normalized text is used. A selector of ":scope"
 * means the block element itself.
 */
export const fieldSelectorSchema = z.object({
  selector: selectorList,
  attr: z.string().min(1).optional(),
});

export const engineSelectorsSchema = z.object({
  engine: z.enum(ENGINE_IDS),
  version: z.literal(1),
  result: z.object({
    /** One element per organic result. */
    container: selectorList,
    /** Blocks matching any of these (or containing a match) are skipped. */
    exclude: z.array(z.string().trim().min(1)).default([]),
    title: fieldSelectorSchema,
    url: fieldSelectorSchema,
    snippet: fieldSelectorSchema.optional(),
    date: fieldSelectorSchema.optional(),
  }),
  suggestions: fieldSelectorSchema.optional(),
  /** Present on an honest "no results" page. */
  noResults: selectorList.optional(),
  /** Present when another page of results exists. */
  nextPage: selectorList.optional(),
  /** Engine-specific extras (token inputs, markers) read by engine code. */
  extra: z.record(z.string(), z.string()).default({}),
});

export type FieldSelector = z.infer<typeof fieldSelectorSchema>;
export type EngineSelectors = z.infer<typeof engineSelectorsSchema>;

const bundledDefaults: Record<EngineId, unknown> = {
  bing: bingDefaults,
  brave: braveDefaults,
  duckduckgo: duckduckgoDefaults,
  google: googleDefaults,
  startpage: startpageDefaults,
};

type SelectorState = {
  current: EngineSelectors;
  source: "bundled" | string;
};

const state = new Map<EngineId, SelectorState>();
let watcherStarted = false;
let retryWatcherAt = 0;

function selectorsOf(selector: string | string[] | undefined) {
  return selector === undefined
    ? []
    : Array.isArray(selector)
      ? selector
      : [selector];
}

// Other extra fields contain plain text, URL prefixes or marker strings.
const extraSelectorKeys: Record<EngineId, string[]> = {
  bing: Object.keys(bingDefaults.extra),
  brave: ["goLinkTarget"],
  duckduckgo: ["nextPageFields", "challengeMarker"],
  google: [
    "resultLink",
    "shownAddress",
    "siteName",
    "snippetLink",
    "correction",
    "areaName",
    "areaUnknown",
    "answerBody",
    "answerCode",
    "answerInvitation",
    ...Object.keys(googleDefaults.extra).filter((key) =>
      /^(?:info|card)[A-Z]/u.test(key),
    ),
  ],
  startpage: ["scInput", "anubisMarker", "captchaMarker"],
};

/** Every CSS selector in a config, for syntax validation. */
function allSelectors(config: EngineSelectors) {
  const { result } = config;

  return [
    ...selectorsOf(result.container),
    ...result.exclude,
    ...[
      result.title,
      result.url,
      result.snippet,
      result.date,
      config.suggestions,
    ]
      .flatMap((field) => selectorsOf(field?.selector))
      .filter((selector) => selector !== ":scope"),
    ...selectorsOf(config.noResults),
    ...selectorsOf(config.nextPage),
    ...extraSelectorKeys[config.engine].flatMap((key) =>
      selectorsOf(config.extra[key]),
    ),
  ];
}

export function parseEngineSelectors(
  engine: EngineId,
  raw: unknown,
): EngineSelectors {
  const parsed = engineSelectorsSchema.parse(raw);

  // Compile every selector up front so a typo in an override is rejected at
  // reload time instead of breaking the engine on the next query.
  for (const selector of allSelectors(parsed)) {
    try {
      if (!selector.trim()) {
        throw new Error("empty selector");
      }
      compile(selector);
    } catch (error) {
      throw new Error(
        `invalid CSS selector ${JSON.stringify(selector)} in ${engine} config: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  if (parsed.engine !== engine) {
    throw new Error(
      `selector config for ${engine} declares engine "${parsed.engine}"`,
    );
  }

  return parsed;
}

function getOverrideDirectory() {
  const dir = process.env.ENGINE_SELECTORS_DIR?.trim();
  return dir ? path.resolve(dir) : undefined;
}

function readOverride(engine: EngineId, dir: string) {
  const file = path.join(dir, `${engine}.json`);
  let text: string;

  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }

  return {
    file,
    selectors: parseEngineSelectors(engine, JSON.parse(text)),
  };
}

function loadInitial(engine: EngineId): SelectorState {
  const dir = getOverrideDirectory();

  if (dir) {
    try {
      const override = readOverride(engine, dir);

      if (override) {
        return { current: override.selectors, source: override.file };
      }
    } catch (error) {
      console.error(
        `[engines] ignoring invalid selector override for ${engine}:`,
        error,
      );
    }
  }

  return {
    current: parseEngineSelectors(engine, bundledDefaults[engine]),
    source: "bundled",
  };
}

function startWatcher() {
  if (watcherStarted || Date.now() < retryWatcherAt) {
    return;
  }
  const dir = getOverrideDirectory();

  if (!dir) {
    return;
  }

  function watchFailed(error: unknown) {
    watcherStarted = false;
    retryWatcherAt = Date.now() + 60_000;
    console.error(`[engines] cannot watch ${dir}:`, error);
  }

  try {
    const watcher = watch(dir, (_event, filename) => {
      const name = filename?.toString().match(/^(.+)\.json$/u)?.[1];

      if (!name || !Object.hasOwn(bundledDefaults, name)) {
        return;
      }

      reloadEngineSelectors(name as EngineId);
    });
    watcher.on("error", (error) => {
      watcher.close();
      watchFailed(error);
    });
    watcher.unref();
    watcherStarted = true;

    if (retryWatcherAt > 0) {
      // Nothing reported the changes made while the directory was unwatched.
      for (const engine of state.keys()) {
        reloadEngineSelectors(engine);
      }
    }
  } catch (error) {
    watchFailed(error);
  }
}

/**
 * Re-reads one engine's override file. Invalid files are rejected and the
 * last good config stays active, so a typo never takes an engine down.
 */
export function reloadEngineSelectors(engine: EngineId) {
  const dir = getOverrideDirectory();

  if (!dir) {
    return;
  }

  try {
    const override = readOverride(engine, dir);
    const next: SelectorState = override
      ? { current: override.selectors, source: override.file }
      : {
          current: parseEngineSelectors(engine, bundledDefaults[engine]),
          source: "bundled",
        };
    state.set(engine, next);
    console.info(`[engines] loaded ${engine} selectors from ${next.source}`);
  } catch (error) {
    console.error(
      `[engines] rejected selector reload for ${engine}, keeping previous:`,
      error,
    );
  }
}

export function getEngineSelectors(engine: EngineId): EngineSelectors {
  startWatcher();
  let entry = state.get(engine);

  if (!entry) {
    entry = loadInitial(engine);
    state.set(engine, entry);
  }

  return entry.current;
}

/** Bundled defaults only, ignoring overrides. Used by fixture tests. */
export function getBundledEngineSelectors(engine: EngineId): EngineSelectors {
  return parseEngineSelectors(engine, bundledDefaults[engine]);
}
