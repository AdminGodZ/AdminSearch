import assert from "node:assert/strict";
import test from "node:test";

import {
  emptySuggestionList,
  suggestionListReducer,
} from "../src/features/search/lib/suggestion-list.ts";

const run = (list, ...actions) => actions.reduce(suggestionListReducer, list);
const receive = (query, ...suggestions) => ({
  type: "receive",
  query,
  suggestions,
});
const expect = (query, ...suggestions) => ({
  type: "expect",
  query,
  suggestions,
});
const down = { type: "move", direction: "next" };
const up = { type: "move", direction: "previous" };
const shown = run(
  emptySuggestionList,
  receive("vel", "velo", "velvet", "velo bern", "schnellvelo"),
);

test("the list keeps its height until the right answer is there", () => {
  const { isOpen, suggestions } = run(shown, expect("velo", "velo kaufen"));
  assert.equal(isOpen, true);
  assert.deepEqual(suggestions, [
    "velo kaufen",
    "velo bern",
    "velvet",
    "schnellvelo",
  ]);

  // Also on the way back, but not for a different text.
  assert.equal(run(shown, expect("ve")).suggestions.length, 4);
  assert.equal(run(shown, expect("rust")).isOpen, false);
  assert.equal(run(shown, receive("velo")).isOpen, false);
  assert.deepEqual(
    run(emptySuggestionList, expect("velo", "velo kaufen")).suggestions,
    ["velo kaufen"],
  );
});

test("rows stay where they are while one of them is chosen", () => {
  const answer = receive("velo", "velo kaufen");
  const chosen = run(shown, expect("velo"), down, answer);
  assert.equal(chosen.isPreviewing, true);
  assert.equal(chosen.suggestions[chosen.highlightedIndex], "velo bern");
  assert.equal(run(chosen, expect("velo", "x")).suggestions.length, 3);

  // Back at the typed text, or with the pointer gone, the answer is shown.
  assert.deepEqual(run(chosen, up).suggestions, ["velo kaufen"]);
  assert.equal(run(chosen, up).isPreviewing, false);
  const hovered = run(shown, { type: "highlight", index: 2 }, answer);
  assert.equal(hovered.isPreviewing, false);
  assert.deepEqual(run(hovered, { type: "highlight", index: -1 }).suggestions, [
    "velo kaufen",
  ]);

  // Typing on makes it an answer to an older text.
  const edited = run(hovered, { type: "edit" });
  assert.equal(edited.highlightedIndex, -1);
  assert.deepEqual(edited.suggestions, shown.suggestions);
  assert.equal(edited.next, undefined);
});

test("a list closed by hand only opens again by hand", () => {
  const closed = run(
    shown,
    expect("velo"),
    { type: "close" },
    receive("velo", "velo kaufen", "velo test"),
  );
  assert.equal(closed.isOpen, false);

  const reopened = run(closed, down);
  assert.equal(reopened.isOpen, true);
  assert.equal(reopened.suggestions[reopened.highlightedIndex], "velo kaufen");
  assert.equal(
    run(closed, { type: "edit" }, receive("velos", "velos alt")).isOpen,
    true,
  );
  assert.equal(run(emptySuggestionList, down).isOpen, false);
});

test("the arrow keys go around by way of the typed text", () => {
  const list = run(emptySuggestionList, receive("v", "va", "vb"));
  const visited = [];
  let current = list;
  for (let step = 0; step < 4; step += 1) {
    current = run(current, down);
    visited.push(current.highlightedIndex);
  }
  assert.deepEqual(visited, [0, 1, -1, 0]);
  assert.equal(run(list, up).highlightedIndex, 1);
});
