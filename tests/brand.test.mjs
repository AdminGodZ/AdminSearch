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

  const header = await read("src/components/site/page-header.tsx");
  assert.match(header, /<Brand \/>/u);
  for (const source of [
    header,
    await read("src/features/search/components/search-page-header.tsx"),
  ]) {
    assert.match(source, /<BrandLink\b/u);
  }

  // The mark has one size and one place on every page, so it never moves.
  assert.doesNotMatch(brand, /ViewTransition|size[:=?]/u);
  assert.match(await read("src/app/page.tsx"), /<PageHeader isHome \/>/u);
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
