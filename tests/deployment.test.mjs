import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Set by Node.js, the operating system or Next.js itself.
const PLATFORM_VARIABLES = new Set(["DISPLAY", "NEXT_RUNTIME", "NODE_ENV"]);

test("every setting the app reads is documented and reaches the container", () => {
  const names = new Set();

  for (const path of globSync("src/**/*.{ts,tsx}", { cwd: root })) {
    for (const [, name] of read(path).matchAll(
      /(?:\benv\.|readIntegerEnv\(\s*")([A-Z][A-Z_]+)/gu,
    )) {
      if (!PLATFORM_VARIABLES.has(name)) names.add(name);
    }
  }

  const dockerfile = read("Dockerfile");
  const compose = read("docker-compose.yml");
  const example = read(".env.example");
  assert.ok(names.size > 10);

  for (const name of names) {
    if (new RegExp(`^ENV ${name}=`, "mu").test(dockerfile)) continue;
    assert.match(compose, new RegExp(`^ {6}${name}: `, "mu"), name);
    assert.match(example, new RegExp(`^${name}=`, "mu"), name);
  }
});

test("the bundled Caddy keeps the client address a proxy in front of it sends", () => {
  assert.match(
    read("docker/caddy/Caddyfile"),
    /servers \{\s*trusted_proxies static private_ranges\s*\}/u,
  );
});
