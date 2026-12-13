import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const overrideDir = mkdtempSync(path.join(tmpdir(), "adminsearch-selectors-"));
process.env.ENGINE_SELECTORS_DIR = overrideDir;

const {
  getBundledEngineSelectors,
  getEngineSelectors,
  parseEngineSelectors,
  reloadEngineSelectors,
} = await import("../src/server/engines/selectors.ts");

test.after(() => rmSync(overrideDir, { recursive: true, force: true }));

function writeOverride(engine, value) {
  writeFileSync(
    path.join(overrideDir, `${engine}.json`),
    typeof value === "string" ? value : JSON.stringify(value),
  );
}

test("bundled selector configs are valid for every engine", () => {
  for (const engine of ["duckduckgo", "brave", "startpage", "mojeek", "bing"]) {
    const selectors = getBundledEngineSelectors(engine);
    assert.equal(selectors.engine, engine);
    assert.notEqual(selectors.result.container, "TODO");
  }
});

test("engine-specific CSS is validated separately from non-selector extras", () => {
  for (const [id, key] of Object.entries({
    bing: "imageCard",
    brave: "goLinkTarget",
    duckduckgo: "nextPageFields",
    startpage: "scInput",
    mojeek: "resultsCount",
  })) {
    const config = getBundledEngineSelectors(id);
    for (const bad of ["div[", "   "]) {
      assert.throws(
        () =>
          parseEngineSelectors(id, {
            ...config,
            extra: { ...config.extra, [key]: bad },
          }),
        /invalid CSS selector/u,
      );
    }
  }
});

test("an override file replaces bundled selectors and invalid reloads keep the last good config", () => {
  const override = {
    ...getBundledEngineSelectors("brave"),
    result: {
      ...getBundledEngineSelectors("brave").result,
      container: "div.override-result",
    },
  };
  writeOverride("brave", override);
  reloadEngineSelectors("brave");
  assert.equal(
    getEngineSelectors("brave").result.container,
    "div.override-result",
  );

  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args);

  try {
    writeOverride("brave", "{ not json");
    reloadEngineSelectors("brave");
    writeOverride("brave", { ...override, engine: "startpage" });
    reloadEngineSelectors("brave");
    writeOverride("brave", {
      ...override,
      result: { ...override.result, container: "div[" },
    });
    reloadEngineSelectors("brave");
  } finally {
    console.error = originalError;
  }

  assert.equal(errors.length, 3, "every bad reload is reported");
  assert.equal(
    getEngineSelectors("brave").result.container,
    "div.override-result",
  );

  rmSync(path.join(overrideDir, "brave.json"));
  reloadEngineSelectors("brave");
  assert.deepEqual(
    getEngineSelectors("brave"),
    getBundledEngineSelectors("brave"),
  );
});

test("the override directory is watched and reloaded on change", async () => {
  writeOverride("mojeek", {
    ...getBundledEngineSelectors("mojeek"),
    result: {
      ...getBundledEngineSelectors("mojeek").result,
      container: "li.watched",
    },
  });

  const deadline = Date.now() + 3_000;
  while (
    getEngineSelectors("mojeek").result.container !== "li.watched" &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  assert.equal(getEngineSelectors("mojeek").result.container, "li.watched");
  rmSync(path.join(overrideDir, "mojeek.json"));
});
