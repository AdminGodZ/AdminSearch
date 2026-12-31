import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isAreaInQuery,
  isSearchArea,
} from "../src/features/search/lib/search-area.ts";

test("a place that the search already names is not shown again", () => {
  for (const [name, query, isNamed] of [
    ["Zürich, Switzerland", "weather zurich", true],
    [
      "Zürich HB, Bahnhofplatz, Zürich",
      "migros öffnungszeiten ZÜRICH HB",
      true,
    ],
    ["New York, NY", "plumber in new york", true],
    ["Dubai - United Arab Emirates", "burj al arab dubai", true],
    ["Zürich, Switzerland", "weather", false],
    ["New York, NY", "new balance shop", false],
    ["Kreuzberg, Friedrichshain-Kreuzberg, Berlin", "pizza berlin", false],
    ["Bern", "bernstein", false],
    ["", "weather", false],
    [undefined, "weather", false],
  ])
    assert.equal(isAreaInQuery({ name }, query), isNamed, `${name}: ${query}`);
});

test("anything else in the browser's memory is not a place", () => {
  for (const area of [{}, { name: "Bern" }]) assert.ok(isSearchArea(area));
  for (const area of [null, undefined, "Bern", { name: 1 }])
    assert.equal(isSearchArea(area), false);
});
