import assert from "node:assert/strict";
import test from "node:test";
import {
  COLOR_FORMATS,
  formatColor,
  hsvToRgb,
  isBright,
  parseColor,
  rgbToHsv,
  shadesOf,
} from "../src/features/tools/lib/color.ts";
import {
  formatDuration,
  parseDuration,
  readDigits,
} from "../src/features/tools/lib/duration.ts";
import { findTool } from "../src/features/tools/lib/find-tool.ts";
import { parseDice, randomInteger } from "../src/features/tools/lib/random.ts";

test("a timer knows how long the search wants it to run", () => {
  for (const [query, seconds] of [
    ["timer 5 minutes", 300],
    ["Timer 10 Minuten", 600],
    ["set a timer for 1 hour 30 minutes", 5400],
    ["timer 1h30m", 5400],
    ["5-minute timer", 300],
    ["90 second timer online", 90],
    ["half an hour timer", 1800],
    ["Stelle einen Timer auf eine halbe Stunde", 1800],
    ["timer für fünf minuten", 300],
    ["countdown 10 minutes", 600],
    ["timer 1:30", 90],
    ["timer 1:00:00", 3600],
    ["timer 5", 300],
    ["timer", undefined],
    ["online timer", undefined],
    ["timer stellen", undefined],
  ])
    assert.deepEqual(
      findTool(query),
      seconds ? { id: "timer", seconds } : { id: "timer" },
      query,
    );
});

test("tools are found in English and German", () => {
  for (const [id, queries] of Object.entries({
    stopwatch: ["stopwatch", "stop watch", "Stoppuhr", "start a stopwatch"],
    coin: [
      "flip a coin",
      "coin flip",
      "heads or tails?",
      "münze werfen",
      "Münzwurf",
      "kopf oder zahl",
    ],
    dice: ["roll a die", "roll dice", "dice roller", "würfeln"],
    color: ["color picker", "colour picker", "farbwähler", "rgb to hex"],
    wheel: ["spin the wheel", "wheel of names", "glücksrad drehen", "spinner"],
  }))
    for (const query of queries)
      assert.deepEqual(findTool(query), { id }, query);

  assert.deepEqual(findTool("yes or no wheel"), {
    id: "wheel",
    isYesOrNo: true,
  });
});

test("dice can be counted or written as in games", () => {
  for (const [query, dice] of [
    ["2d6", [6, 6]],
    ["roll d20", [20]],
    ["roll 2d6 + d8", [6, 6, 8]],
    ["3W6", [6, 6, 6]],
    ["d20 dice", [20]],
    ["roll two dice", [6, 6]],
    ["mit 3 würfeln würfeln", [6, 6, 6]],
  ])
    assert.deepEqual(findTool(query), { id: "dice", dice }, query);

  // There is no such die, or too many of them.
  for (const text of ["2d7", "99d6", "0d6", "nothing"])
    assert.equal(parseDice(text), undefined, text);
});

test("a random number stays within the limits of the search", () => {
  for (const [query, from, to] of [
    ["random number", 1, 100],
    ["random number generator", 1, 100],
    ["random number 1-10", 1, 10],
    ["random number between 5 and 50", 5, 50],
    ["random number 20 20", 20, 20],
    ["random number 10", 1, 10],
    ["random number 50 to 5", 5, 50],
    ["pick a number between 1 and 10", 1, 10],
    ["Zufallszahl zwischen 1 und 6", 1, 6],
    ["zufallszahl -5 bis 5", -5, 5],
    ["zufallsgenerator", 1, 100],
  ])
    assert.deepEqual(findTool(query), { id: "random", from, to }, query);
});

test("a color in the search opens the picker with it", () => {
  for (const [query, hex] of [
    ["#ff8800", "#ff8800"],
    ["#F80", "#ff8800"],
    ["#123456", "#123456"],
    ["hex color ff8800", "#ff8800"],
    ["farbe #0af", "#00aaff"],
    ["rgb(255, 136, 0)", "#ff8800"],
    ["rgb 255 136 0", "#ff8800"],
    ["rgb(255,136,0) to hex", "#ff8800"],
    ["hsl(32, 100%, 50%)", "#ff8800"],
    ["cmyk(0%, 47%, 100%, 0%)", "#ff8700"],
  ]) {
    const tool = findTool(query);
    assert.equal(tool?.id, "color", query);
    assert.equal(formatColor(tool.color, "hex"), hex, query);
  }
});

test("ordinary searches open no tool", () => {
  for (const query of [
    "",
    "countdown",
    "timer switch",
    "555 timer",
    "timer 555",
    "egg timer",
    "apple watch",
    "coin",
    "bitcoin",
    "how to flip a coin and always win",
    "dice",
    "d20",
    "iphone 16",
    "random",
    "random access memory",
    "zahl",
    "#123",
    "123456",
    "facade",
    "facade color",
    "ff8800",
    "color 613",
    "rgb",
    "rgb led strip",
    "rgb(300, 0, 0)",
    "wheel",
    "glücksrad",
    "fidget spinner",
    "wheel of fortune",
    `timer ${"5 minutes ".repeat(20)}`,
  ])
    assert.equal(findTool(query), undefined, query);
});

test("durations are read and written", () => {
  assert.equal(parseDuration("1 h 5 min 10 s"), 3910);
  assert.equal(parseDuration("1.5 hours"), 5400);
  assert.equal(parseDuration("0 minutes"), undefined);
  assert.equal(parseDuration("999 hours"), undefined);
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(65), "1:05");
  assert.equal(formatDuration(3905), "1:05:05");
});

test("typed digits fill a time from the right", () => {
  assert.deepEqual(readDigits("5"), { seconds: 5, text: "0:05" });
  assert.deepEqual(readDigits("0:055"), { seconds: 55, text: "0:55" });
  assert.deepEqual(readDigits("130"), { seconds: 90, text: "1:30" });
  // 90 seconds stay as they were typed.
  assert.deepEqual(readDigits("90"), { seconds: 90, text: "0:90" });
  assert.deepEqual(readDigits("1:0000"), { seconds: 3600, text: "1:00:00" });
  assert.deepEqual(readDigits(""), { seconds: 0, text: "0:00" });
});

test("colors survive every format", () => {
  for (const hex of ["#000000", "#ffffff", "#808080", "#1f4a68", "#c64c13"]) {
    const color = parseColor(hex);
    assert.deepEqual(rgbToHsv(hsvToRgb(color)), color, hex);
    for (const format of COLOR_FORMATS) {
      const again = hsvToRgb(parseColor(formatColor(color, format)));
      // Whole percents are not exact.
      hsvToRgb(color).forEach((channel, index) => {
        assert.ok(Math.abs(channel - again[index]) <= 3, `${hex} ${format}`);
      });
    }
  }
  assert.equal(formatColor(parseColor("#ff8800"), "hsl"), "hsl(32, 100%, 50%)");
  assert.equal(formatColor([359.9, 1, 1], "hsv"), "hsv(0, 100%, 100%)");
});

test("shades go from light to dark in the same hue", () => {
  const shades = shadesOf(parseColor("#ff8800"));
  assert.equal(formatColor(shades[4], "hex"), "#ff8800");
  assert.ok(isBright(shades[0]));
  assert.ok(!isBright(shades.at(-1)));
  // Gray has no hue to show.
  for (const shade of shadesOf(parseColor("#808080")))
    assert.equal(new Set(hsvToRgb(shade)).size, 1);
});

test("random numbers reach both limits and nothing beyond", () => {
  const seen = new Set();
  for (let count = 0; count < 500; count += 1) seen.add(randomInteger(-1, 2));
  assert.deepEqual([...seen].sort(), [-1, 0, 1, 2]);
  assert.equal(randomInteger(7, 7), 7);
  const large = randomInteger(-999_999_999, 999_999_999);
  assert.ok(Number.isSafeInteger(large) && Math.abs(large) <= 999_999_999);
});
