import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const source = new URL("../src/", import.meta.url);

test("nothing gets a ring, a border around it or a visible outline", async () => {
  const files = (await readdir(source, { recursive: true })).filter((name) =>
    name.endsWith(".tsx"),
  );
  assert.ok(files.length > 30);

  for (const name of files) {
    const text = await readFile(new URL(name, source), "utf8");

    // One-sided borders are dividers.
    for (const [classes] of text.matchAll(/"[^"\n]*"/gu)) {
      assert.doesNotMatch(
        classes,
        /(?:^"|[\s:])(?:ring(?:-(?:[1-9]|\[)[^\s"]*)?|border(?:-[1-9]|-\[[^\s"]*)?|outline(?:-[1-9])?)(?=[\s"])/u,
        name,
      );
    }
  }

  const styles = await readFile(new URL("app/globals.css", source), "utf8");
  const outlines = [...styles.matchAll(/outline(?:-color)?: ([^;]+);/gu)];
  assert.equal(outlines.length, 2);
  for (const [, value] of outlines) assert.match(value, /transparent$/u);
});
