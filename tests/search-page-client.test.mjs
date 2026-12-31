import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// The project has no DOM test setup. These checks pin down the parts of the
// markup and event wiring that fixed bugs found in a real browser.
const read = (path) =>
  readFile(new URL(`../src/${path}`, import.meta.url), "utf8");
const component = (name) => read(`features/search/components/${name}`);

test("search, tabs and filters all build on the pending URL", async () => {
  const [navigation, shell, ...controls] = await Promise.all([
    component("use-search-navigation.ts"),
    component("search-shell.tsx"),
    component("search-tabs.tsx"),
    component("filters.tsx"),
    component("search-form.tsx"),
  ]);

  assert.match(navigation, /useOptimistic\(committed\)/u);
  assert.match(navigation, /mergeSearchParams\(target,/u);
  assert.match(shell, /getSearchPageState\(target, preferences\)/u);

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
  const [route, shell] = await Promise.all([
    read("app/search/page.tsx"),
    component("search-shell.tsx"),
  ]);

  assert.match(route, /absolute: `AdminSearch - \$\{currentQuery\}`/u);
  assert.match(shell, /document\.title = `AdminSearch - \$\{currentQuery\}`/u);
});

test("a news result without a snippet still shows its date", async () => {
  const card = await component("result-card.tsx");

  assert.match(card, /\{result\.snippet \|\| publishedAt \? \(/u);
});

test("the results page is ready before a search starts", async () => {
  const [home, layout, loading, page] = await Promise.all([
    component("home-search-form-client.tsx"),
    read("app/search/layout.tsx"),
    read("app/search/loading.tsx"),
    read("app/search/page.tsx"),
  ]);

  // The router reuses this page for any query only if it was loaded without
  // one, and only up to its loading state.
  assert.match(home, /router\.prefetch\("\/search", \{ onInvalidate:/u);
  assert.match(loading, /<ResultsPending \/>/u);
  assert.match(layout, /<SearchShell\b/u);
  // So nothing in the frame may depend on the query.
  assert.doesNotMatch(layout, /searchParams|loadInitialSearch/u);
  assert.doesNotMatch(page, /await loadInitialSearch/u);
});

test("the placeholder and the light in the field share one sign", async () => {
  const [css, loading, results] = await Promise.all([
    read("app/globals.css"),
    component("loading-results.tsx"),
    component("search-page-client.tsx"),
  ]);

  assert.equal(css.match(/:has\(\[data-loading-results\]\)/gu)?.length, 2);
  assert.match(loading, /<span hidden data-loading-results="" \/>/u);
  assert.match(results, /fallback=\{<ResultsPending \/>\}/u);
});

test("settings and privacy open without waiting for the server", async () => {
  const [header, footer, brand, config] = await Promise.all([
    read("components/site/header.tsx"),
    read("components/site/footer.tsx"),
    read("components/site/brand.tsx"),
    read("../next.config.ts"),
  ]);

  // Without the word, only a page with a loading state is loaded ahead.
  assert.match(header, /<Link href="\/settings" prefetch /u);
  assert.match(footer, /<Link href="\/privacy" prefetch /u);
  assert.match(brand, /href="\/"\s+prefetch/u);
  // The default of 5 minutes is over before a sleeping server is noticed.
  assert.match(config, /staleTimes: \{ static: 24 \* 60 \* 60 \}/u);
});
