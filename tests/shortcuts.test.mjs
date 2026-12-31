import assert from "node:assert/strict";
import test from "node:test";

import { isPageShortcut } from "../src/features/search/lib/shortcuts.ts";

/** An element inside of the given one, or of nothing that takes keys. */
function inside(t, selector) {
  globalThis.Element = class {
    closest(selectors) {
      return selectors.split(", ").includes(selector) ? this : null;
    }
  };
  t.after(() => {
    delete globalThis.Element;
  });
  return new globalThis.Element();
}

test("a plain key on the page is a shortcut", (t) => {
  assert.equal(isPageShortcut({ target: inside(t) }), true);
});

test("keys typed into fields, dialogs and open menus stay there", (t) => {
  for (const selector of [
    "input",
    "textarea",
    "[role=dialog]",
    "[role=menu]",
    "[role=listbox]",
  ]) {
    const target = inside(t, selector);
    assert.equal(isPageShortcut({ target }), false, selector);
  }
});

test("browser shortcuts and handled keys are left alone", (t) => {
  const target = inside(t);

  for (const property of ["metaKey", "ctrlKey", "altKey", "defaultPrevented"]) {
    assert.equal(isPageShortcut({ target, [property]: true }), false, property);
  }
});
