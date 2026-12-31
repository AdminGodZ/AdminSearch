import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The project has no DOM test setup. These checks pin down the parts of the
// markup and event wiring that fixed bugs found in a real browser.
const read = (path) =>
  readFile(new URL(`../src/${path}`, import.meta.url), "utf8");
const component = (name) => read(`features/search/components/${name}`);

test("search, tabs and filters all build on the pending URL", async () => {
  const [navigation, page, ...controls] = await Promise.all([
    component("use-search-navigation.ts"),
    component("search-page-client.tsx"),
    component("search-tabs.tsx"),
    component("filters.tsx"),
    component("search-form.tsx"),
  ]);

  assert.match(navigation, /useOptimistic\(committed\)/u);
  assert.match(navigation, /mergeSearchParams\(target,/u);
  assert.match(page, /getSearchPageState\(target, preferences\)/u);

  for (const source of controls) {
    assert.doesNotMatch(source, /useSearchParams|useRouter|window\.location/u);
  }
});

test("a suggestion under a resting pointer is not selected", async () => {
  const suggestions = await component("search-suggestions.tsx");

  assert.doesNotMatch(suggestions, /onMouseEnter|onMouseOver|hover:/u);
  assert.match(suggestions, /onMouseMove=\{\(\) => onHighlight\(index\)\}/u);
  assert.match(suggestions, /onMouseLeave=\{\(\) => onHighlight\(-1\)\}/u);
});

test("a new default query does not remount the input being typed in", async () => {
  const [form, input] = await Promise.all([
    component("search-form.tsx"),
    component("search-input.tsx"),
  ]);

  assert.doesNotMatch(form, /key=\{defaultQuery\}/u);
  assert.match(input, /if \(defaultValue !== shownDefault\)/u);
});

test("a clicked suggestion is still in the field when the search is sent", async () => {
  const input = await component("search-input.tsx");

  // The rendered value is still the typed text while the field is left.
  assert.match(
    input,
    /onBlur=\{\(event\) => \{[^}]*setValue\(event\.currentTarget\.value\);/u,
  );
});

test("the load more button keeps the keyboard focus while it loads", async () => {
  const page = await component("search-page-client.tsx");

  assert.doesNotMatch(page, /\sdisabled=\{isLoadingMore\}/u);
  assert.equal(page.match(/aria-disabled=\{isLoadingMore\}/gu)?.length, 2);
});

test("the tab list contains only tabs", async () => {
  const tabs = await component("search-tabs.tsx");
  const list = tabs.slice(
    tabs.indexOf("<Tabs.List"),
    tabs.indexOf("</Tabs.List"),
  );

  assert.doesNotMatch(list, /trailingContent/u);
  assert.match(tabs, /\{trailingContent\}/u);
  assert.match(list, /aria-controls=\{undefined\}/u);
});

test("the query title is set on the server as well as in the browser", async () => {
  const [route, page] = await Promise.all([
    read("app/search/page.tsx"),
    component("search-page-client.tsx"),
  ]);

  assert.match(route, /absolute: `AdminSearch - \$\{currentQuery\}`/u);
  assert.match(page, /document\.title = `AdminSearch - \$\{currentQuery\}`/u);
});

test("a news result without a snippet still shows its date", async () => {
  const card = await component("result-card.tsx");

  assert.match(card, /\{result\.snippet \|\| publishedAt \? \(/u);
});
