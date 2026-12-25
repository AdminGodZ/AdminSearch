import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(
  new URL("../src/server/engines/cli.ts", import.meta.url),
);

// Replaces the engine registry, so the CLI never reaches the network.
const stub = `
  import { registerHooks } from "node:module";
  const source = \`
    export const isEngineId = () => true;
    export const getSearchEngines = () => ({
      search: async () => ({
        engines: [], results: [], suggestions: ["x".repeat(1_000_000)],
        allFailed: process.env.ALL_FAILED === "1", tookMs: 1,
      }),
    });
  \`;
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier === "./index.ts"
        ? { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true }
        : next(specifier, context),
  });
`;

function run(args, { env = {}, onStdout }) {
  const child = spawn(
    process.execPath,
    [
      "--import",
      `data:text/javascript,${encodeURIComponent(stub)}`,
      cli,
      ...args,
    ],
    { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (data) => {
    stderr += data;
  });
  onStdout(child.stdout);
  return new Promise((resolve) => {
    child.on("close", (code) => resolve({ code, stderr }));
  });
}

test("the CLI writes all of its JSON to a slow pipe before it exits", async () => {
  for (const [ALL_FAILED, expected] of [
    ["0", 0],
    ["1", 1],
  ]) {
    let output = "";
    const { code } = await run(["rust", "--json"], {
      env: { ALL_FAILED },
      onStdout: (stdout) => {
        setTimeout(() => {
          stdout.on("data", (data) => {
            output += data;
          });
        }, 300);
      },
    });
    assert.equal(code, expected);
    assert.equal(JSON.parse(output).suggestions[0].length, 1_000_000);
  }
});

test("the CLI exits quietly when its reader closes the pipe early", async () => {
  const { code, stderr } = await run(["rust", "--json"], {
    onStdout: (stdout) => stdout.once("data", () => stdout.destroy()),
  });
  assert.equal(code, 0);
  assert.doesNotMatch(stderr, /EPIPE/u);
});
