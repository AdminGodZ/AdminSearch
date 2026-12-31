import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ELEMENT_KINDS,
  ELEMENTS,
  findElements,
  neighborOf,
} from "../src/features/tools/lib/elements.ts";

const element = (symbol) => ELEMENTS.find((item) => item.symbol === symbol);
/** How many electrons the symbol in brackets stands for. */
const CORES = { He: 2, Ne: 10, Ar: 18, Kr: 36, Xe: 54, Rn: 86 };

test("every element has a place of its own and the right electrons", () => {
  assert.equal(ELEMENTS.length, 118);
  assert.equal(new Set(ELEMENTS.map(({ symbol }) => symbol)).size, 118);
  const places = ELEMENTS.map(({ column, row }) => `${row} ${column}`);
  assert.equal(new Set(places).size, 118);

  for (const item of ELEMENTS) {
    const { electrons, kind, mass, names, number, symbol } = item;
    const [, core, shells] = /^(?:\[(\w+)\] )?(.+)$/u.exec(electrons);
    const count = shells
      .split(" ")
      .reduce((sum, shell) => sum + Number(shell.slice(2)), CORES[core] ?? 0);
    assert.equal(count, number, symbol);
    assert.ok(ELEMENT_KINDS.includes(kind), symbol);
    assert.ok(names.en && names.de && Number(mass) > 0, symbol);
    assert.ok(item.column >= 1 && item.column <= 18, symbol);
    if (item.melts && item.boils) assert.ok(item.melts < item.boils, symbol);
  }
});

test("elements stand where they do in every table", () => {
  for (const [symbol, period, group] of [
    ["H", 1, 1],
    ["He", 1, 18],
    ["Be", 2, 2],
    ["B", 2, 13],
    ["Fe", 4, 8],
    ["I", 5, 17],
    ["Hf", 6, 4],
    ["Og", 7, 18],
    ["La", 6, undefined],
    ["Lr", 7, undefined],
  ]) {
    const { group: ownGroup, period: ownPeriod } = element(symbol);
    assert.deepEqual([ownPeriod, ownGroup], [period, group], symbol);
  }
});

test("an element is found by symbol, number and name", () => {
  const best = (search) => findElements(search)[0]?.symbol;
  for (const [search, symbol] of [
    ["fe", "Fe"],
    [" Iron ", "Fe"],
    ["eisen", "Fe"],
    ["26", "Fe"],
    // The symbol counts more than the start of "iron".
    ["ir", "Ir"],
    ["iro", "Fe"],
    ["jod", "I"],
    ["aluminium", "Al"],
    ["aluminum", "Al"],
    ["wasser", "H"],
    ["sulphur", "S"],
    ["", undefined],
    ["119", undefined],
    ["water", undefined],
  ]) {
    assert.equal(best(search), symbol, search);
  }
});

test("the arrow keys go over the gaps", () => {
  for (const [from, key, to] of [
    ["H", "ArrowRight", "He"],
    ["He", "ArrowLeft", "H"],
    ["Be", "ArrowRight", "B"],
    ["Y", "ArrowDown", "La"],
    ["La", "ArrowUp", "Y"],
    ["Ba", "ArrowRight", "Hf"],
    ["H", "ArrowUp", undefined],
    ["Lr", "ArrowRight", undefined],
  ]) {
    assert.equal(neighborOf(element(from), key)?.symbol, to, `${from} ${key}`);
  }
});
