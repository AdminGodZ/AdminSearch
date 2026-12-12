import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const overrideDir = mkdtempSync(path.join(tmpdir(), "adminsearch-selectors-"));
process.env.ENGINE_SELECTORS_DIR = overrideDir;

const { getBundledEngineSelectors, getEngineSelectors, reloadEngineSelectors } =
  await import("../src/server/engines/selectors.ts");

test.after(() => rmSync(overrideDir, { recursive: true, force: true }));

function writeOverride(engine, value) {
  writeFileSync(
    path.join(overrideDir, `${engine}.json`),
    typeof value === "string" ? value : JSON.stringify(value),
  );
}

test("bundled selector configs are valid for every engine", () => {
  for (const engine of ["duckduckgo", "brave", "startpage", "mojeek"]) {
    const selectors = getBundledEngineSelectors(engine);
    assert.equal(selectors.engine, engine);
    assert.notEqual(selectors.result.container, "TODO");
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
  } finally {
    console.error = originalError;
  }

  assert.equal(errors.length, 2, "both bad reloads are reported");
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
