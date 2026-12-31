import assert from "node:assert/strict";
import test from "node:test";

import { splitAnswer } from "../src/features/search/lib/answer-parts.ts";
import { getImageRatio } from "../src/features/search/lib/image-ratio.ts";
import { formatResultDate } from "../src/features/search/lib/result-date.ts";

test("an ISO date is written out in the page language and stays on its UTC day", () => {
  assert.equal(formatResultDate("2026-12-30", "en"), "Dec 30, 2026");
  assert.equal(formatResultDate("2026-12-30T23:59:59Z", "en"), "Dec 30, 2026");
  assert.equal(formatResultDate("2026-12-30T00:00:00Z", "de"), "30.12.2026");
});

test("a date in words is shown the way the engine wrote it", () => {
  assert.equal(formatResultDate(" 3 hours ago ", "en"), "3 hours ago");
  assert.equal(formatResultDate("2026-99-99", "en"), "2026-99-99");
  assert.equal(formatResultDate("  ", "en"), undefined);
  assert.equal(formatResultDate(undefined, "en"), undefined);
});

test("an image keeps its shape unless it is extremely wide or tall", () => {
  assert.equal(getImageRatio("1920 × 1080"), 1.778);
  assert.equal(getImageRatio("600 × 800"), 0.75);
  assert.equal(getImageRatio("8000 × 500"), 2.4);
  assert.equal(getImageRatio("300 × 4000"), 0.6);
});

test("an image without a usable size gets a common shape", () => {
  for (const resolution of [undefined, "", "large", "0 × 0", "5 × 0"]) {
    assert.equal(getImageRatio(resolution), 4 / 3, resolution);
  }
});

test("an answer is split into the question and its result", () => {
  assert.deepEqual(splitAnswer("100 cm = 1 m"), {
    question: "100 cm",
    result: "1 m",
  });
  assert.deepEqual(splitAnswer("Europe/Berlin · 14:05"), {
    question: "Europe/Berlin",
    result: "14:05",
  });
  assert.deepEqual(splitAnswer("192.0.2.1"), {
    question: undefined,
    result: "192.0.2.1",
  });
});
