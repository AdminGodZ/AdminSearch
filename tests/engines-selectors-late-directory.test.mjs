import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const parent = mkdtempSync(path.join(tmpdir(), "adminsearch-selectors-"));
const overrideDir = path.join(parent, "late");
process.env.ENGINE_SELECTORS_DIR = overrideDir;

const { getBundledEngineSelectors, getEngineSelectors } = await import(
  "../src/server/engines/selectors.ts"
);

test.after(() => rmSync(parent, { recursive: true, force: true }));

test("overrides created before the directory could be watched are loaded", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "info", () => {});

  const bundled = getBundledEngineSelectors("brave");
  assert.deepEqual(getEngineSelectors("brave"), bundled);

  mkdirSync(overrideDir);
  writeFileSync(
    path.join(overrideDir, "brave.json"),
    JSON.stringify({
      ...bundled,
      result: { ...bundled.result, container: "div.late" },
    }),
  );
  t.mock.timers.tick(61_000);

  assert.equal(getEngineSelectors("brave").result.container, "div.late");
});
