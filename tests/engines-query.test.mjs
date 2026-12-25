import assert from "node:assert/strict";
import test from "node:test";

import { quoteBangs, splitLanguage } from "../src/server/engines/query.ts";

test("quoteBangs quotes bang commands and nothing else", () => {
  for (const [query, expected] of [
    ["!w rust", "'!w' rust"],
    ["rust !g", "rust '!g'"],
    ["css !important rule", "css '!important' rule"],
    ['"foo !w"', "\"foo '!w'\""],
    ["'!w' rust", "'!w' rust"],
    ["a != b", "a != b"],
    ["wow! really", "wow! really"],
    ["hello !", "hello !"],
    ["rust  borrow", "rust  borrow"],
  ]) {
    assert.equal(quoteBangs(query), expected);
  }
});

test("splitLanguage finds the country behind a script subtag", () => {
  for (const [language, base, country] of [
    ["de", "de", undefined],
    ["de-CH", "de", "CH"],
    ["DE-ch", "de", "CH"],
    ["zh-Hant-TW", "zh", "TW"],
    ["zh-Hant", "zh", undefined],
    ["es-419", "es", undefined],
    ["en-UK", "en", "GB"],
    [undefined, "", undefined],
  ]) {
    assert.deepEqual(splitLanguage(language), { base, country });
  }
});
