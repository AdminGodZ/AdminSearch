import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function read(path, encoding = "utf8") {
  return readFile(new URL(`../${path}`, import.meta.url), encoding);
}

test("the homepage and home links use one theme-aware inline mark", async () => {
  const brand = await read("src/components/site/brand.tsx");
  assert.match(brand, /fill="currentColor"/u);
  assert.match(brand, /aria-hidden="true"/u);
  assert.doesNotMatch(brand, /next\/image|next-themes|<img\b/u);
  assert.match(brand, /href="\/"/u);
  assert.match(brand, /<Kestrel\b/u);
  // Black or white like the published logo, never a color of its own.
  assert.doesNotMatch(brand, /\btext-(?!\[\d)/u);

  assert.match(await read("src/app/page.tsx"), /<h1>\s*<Brand\b/u);

  for (const page of [
    "src/components/site/page-header.tsx",
    "src/features/search/components/search-page-header.tsx",
  ]) {
    assert.match(await read(page), /<BrandLink\b/u, page);
  }

  // It must not travel from its place on one page to its place on the next.
  assert.doesNotMatch(brand, /ViewTransition/u);
});

test("the app and published artwork share the Kestrel silhouette", async () => {
  const brand = await read("src/components/site/brand.tsx");
  const path = brand.match(/\bd="([^"]+)"/u)?.[1];
  assert.ok(path);

  for (const variant of [
    "banner",
    "icon-dark",
    "icon-light",
    "logo-black",
    "logo-white",
    "logo-stacked-black",
    "logo-stacked-white",
    "mark-black",
    "mark-white",
  ]) {
    const svg = await read(`assets/logo/adminsearch-${variant}.svg`);
    assert.ok(svg.includes(path), variant);
  }

  for (const tone of ["black", "white"]) {
    const file = `adminsearch-mark-${tone}.png`;
    assert.deepEqual(
      await read(`public/${file}`, null),
      await read(`assets/logo/${file}`, null),
    );
  }
});

test("the design is black, white and gray, apart from what color says", async () => {
  const css = await read("src/app/globals.css");
  // Links, what Google marks in an answer, prices that go up and down, errors
  // and the cards of a referee.
  const colored = new Set([
    "link",
    "visited",
    "mark",
    "rise",
    "fall",
    "destructive",
    "caution",
  ]);
  const tokens = [...css.matchAll(/^ {2}--([\w-]+): #(\w{6})/gmu)];
  assert.ok(tokens.length > 50);

  for (const [, name, hex] of tokens) {
    if (colored.has(name)) continue;
    assert.equal(new Set(hex.match(/../gu)).size, 1, `--${name}: #${hex}`);
  }
});
