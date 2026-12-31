import assert from "node:assert/strict";
import test from "node:test";
import { calculateAnswer } from "../src/features/search/lib/calculator.ts";
import {
  calculate,
  closeBrackets,
  describe,
  dropLast,
} from "../src/features/tools/lib/calculate.ts";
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
import {
  cellsAround,
  MINE_SIZES,
  minesLeft,
  newMineField,
  openCell,
  toggleFlag,
} from "../src/features/tools/lib/games/minesweeper.ts";
import {
  hasWonSnake,
  newSnakeGame,
  SNAKE_COLUMNS,
  SNAKE_ROWS,
  snakeLine,
  stepSnake,
  turnSnake,
} from "../src/features/tools/lib/games/snake.ts";
import {
  chooseCell,
  EMPTY_BOARD,
  freeCells,
  nextMark,
  placeMark,
  winningLine,
} from "../src/features/tools/lib/games/tic-tac-toe.ts";
import {
  findPitch,
  frequencyOf,
  INSTRUMENTS,
  noteAt,
} from "../src/features/tools/lib/pitch.ts";
import {
  draw,
  parseDice,
  randomInteger,
  shuffled,
} from "../src/features/tools/lib/random.ts";
import {
  BREATHING,
  breathAt,
  breathingSeconds,
  clampBpm,
  tap,
  tempoName,
} from "../src/features/tools/lib/rhythm.ts";
import {
  convert,
  QUANTITIES,
  unitsOf,
} from "../src/features/tools/lib/units.ts";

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

test("music and breathing tools start as the search says", () => {
  for (const [query, tool] of [
    ["metronome", { id: "metronome" }],
    ["Metronom", { id: "metronome" }],
    ["metronome 120 bpm", { id: "metronome", bpm: 120 }],
    ["metronom mit 90 bpm", { id: "metronome", bpm: 90 }],
    ["80 bpm metronome", { id: "metronome", bpm: 80 }],
    ["guitar tuner", { id: "tuner" }],
    ["online tuner", { id: "tuner" }],
    ["Stimmgerät", { id: "tuner" }],
    ["gitarre stimmen", { id: "tuner" }],
    ["ukulele tuner", { id: "tuner", instrument: "ukulele" }],
    ["bass tuner online", { id: "tuner", instrument: "bass" }],
    ["geigen stimmgerät", { id: "tuner", instrument: "violin" }],
    ["breathing exercise", { id: "breathing" }],
    ["1 minute breathing exercise", { id: "breathing" }],
    ["Atemübung", { id: "breathing" }],
    ["box breathing", { id: "breathing", pattern: "box" }],
    ["4-7-8 breathing technique", { id: "breathing", pattern: "sleep" }],
  ])
    assert.deepEqual(findTool(query), tool, query);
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
    "tuner",
    "ecu tuner",
    "tuna",
    "120 bpm",
    "120 bpm songs",
    "metronome band",
    "breathing",
    "breathe lyrics",
    "atem",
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

test("calculations are found in signs and in words", () => {
  for (const [query, result, locale] of [
    ["1+1", 2],
    ["12 * (3 + 4)", 84],
    ["12 × (3 + 4) ÷ 2", 42],
    ["what is 5 x 3", 15],
    ["5 x 3 =", 15],
    ["15% of 80", 12],
    ["15 prozent von 80", 12],
    ["20% off 50", 40],
    ["square root of 16", 4],
    ["wurzel aus 16", 4],
    ["2 plus 3 mal 4", 14],
    ["9 geteilt durch 3", 3],
    ["2 to the power of 10", 1024],
    ["5²", 25],
    ["5!", 120],
    ["10/4", 2.5],
    ["1,000 * 2", 2000],
    ["1.000 * 2", 2000, "de"],
    ["1,5 * 2", 3, "de"],
  ]) {
    const tool = findTool(query, locale);
    assert.equal(tool?.id, "calculator", query);
    assert.equal(calculate(tool.calculation, { locale }), result, query);
  }
  assert.deepEqual(findTool("calculator"), { id: "calculator" });
  assert.deepEqual(findTool("Taschenrechner"), { id: "calculator" });
});

test("numbers that are something else are not calculated", () => {
  for (const query of [
    "9/11",
    "24/7",
    "+49 89 1234567",
    "2026-12-13",
    "4-4-2",
    "-40",
    "20 x 30",
    "e-5",
    "c++",
    "wd-40",
    "covid-19",
    "a+b",
    "5+",
    "tip calculator",
    "oneplus 12",
  ])
    assert.equal(findTool(query), undefined, query);
});

test("the calculator agrees with the server", () => {
  for (const text of [
    "-2^2",
    "2^3^2",
    "2^-1",
    "3! + 2",
    "100 + 10%",
    "100 - 10%",
    "200 * 10%",
    "-8 % 3",
    "2(3 + 4)",
    "(1 + 2)(3 + 4)",
    "6/2(1 + 2)",
    "1/2pi",
    "7 - 3 - 2",
    "round(2.345, 2)",
    "round(-2.6)",
    "gcd(48, 18) + lcm(4, 5)",
    "log(100) + log(8, 2) + log2(8)",
    "nthRoot(27, 3)",
    "mod(7, 4)",
    "sqrt(9) + sign(-3)",
    "1e3 + .5",
    "1 ++",
    "2 3",
    "(1 + 2",
    "1/0",
    "1.2.3 + 1",
  ]) {
    const server = calculateAnswer(text)?.split(" = ").at(-1);
    const result = calculate(text);
    if (server === undefined) assert.equal(result, undefined, text);
    else assert.ok(Math.abs(result - Number(server)) < 1e-9, text);
  }
});

test("the calculator knows angles, its last result and open brackets", () => {
  assert.equal(calculate("sin(180)", { angles: "degrees" }), 0);
  assert.equal(calculate("tan(90)", { angles: "degrees" }), undefined);
  assert.equal(calculate("sin(π/2)"), 1);
  assert.equal(calculate("Ans × 2", { answer: 21 }), 42);
  assert.equal(calculate("Ans × 2"), undefined);
  assert.equal(calculate(closeBrackets("√(16")), 4);
  assert.equal(calculate("√16 + 9"), 13);
  assert.equal(calculate(""), undefined);
  assert.equal(calculate(`${"(".repeat(100)}1${")".repeat(100)}`), 1);
  // There is no such function, not even from the language itself.
  assert.equal(calculate("constructor(1)"), undefined);

  assert.equal(describe("12*(3+4)-2^-1"), "12 × (3 + 4) − 2^−1");
  assert.equal(describe("1.234,5*sqrt(2)", "de"), "1234,5 × √(2)");
  assert.equal(describe("ans*2"), "Ans × 2");
  assert.equal(describe("pow(2; 3)", "de"), "pow(2; 3)");
  assert.equal(dropLast("12+sin("), "12+");
  assert.equal(dropLast("12+Ans"), "12+");
  assert.equal(dropLast("√("), "");
  assert.equal(dropLast("123"), "12");
});

test("conversions are found in English and German", () => {
  for (const [query, result, locale] of [
    ["5 miles in km", 8.04672],
    ["convert 5 kg to lbs", 11.0231131],
    ["100 fahrenheit to celsius", 37.7777778],
    ["-40 °C in °F", -40],
    ["0 K in celsius", -273.15],
    ["30 c to f", 86],
    // An ounce is a weight here and a volume there.
    ["12 oz to g", 340.194278],
    ["12 oz to ml", 354.882355],
    ["1 1/2 cups to ml", 354.882355],
    ["1½ cups to ml", 354.882355],
    ["5'11 in cm", 180.34],
    ["5 ft 11 in to cm", 180.34],
    ["50 km/h to mph", 31.0685596],
    ["8 l/100km in mpg", 29.4018229],
    ["100 mbps to MB/s", 12.5],
    ["10 m² in ft²", 107.639104],
    ["1 GiB in MB", 1073.741824],
    ["how many feet in a mile", 5280],
    ["how many ml are in 2 cups", 473.176473],
    ["wie viel gramm sind 2 pfund", 907.18474],
    ["wie viele ml hat ein liter", 1000],
    ["1 jahr in tagen", 365.2425],
    ["km to miles", 0.62137119],
    ["1.234,5 m in km", 1.2345, "de"],
  ]) {
    const tool = findTool(query, locale);
    assert.equal(tool?.id, "converter", query);
    const converted = convert(tool.amount, tool);
    assert.ok(Math.abs(converted - result) < 1e-6, `${query}: ${converted}`);
  }

  assert.deepEqual(findTool("unit converter"), { id: "converter" });
  assert.deepEqual(findTool("Längenumrechner"), {
    id: "converter",
    quantity: "length",
  });
  assert.deepEqual(findTool("temperature converter"), {
    id: "converter",
    quantity: "temperature",
  });
  for (const query of [
    "hotels in rome",
    "time in tokyo",
    "100 usd to chf",
    "5 kg in cm",
    "hello in french",
    "currency converter",
    "pdf to word",
    "gold in g",
  ])
    assert.equal(findTool(query), undefined, query);
});

test("every unit can be changed into every other one and back", () => {
  for (const quantity of QUANTITIES) {
    const ids = unitsOf(quantity).map(({ id }) => id);
    assert.equal(new Set(ids).size, ids.length, quantity);
    for (const from of ids)
      for (const to of ids) {
        const there = convert(3, { quantity, from, to });
        const back = convert(there, { quantity, from: to, to: from });
        assert.ok(Math.abs(back - 3) < 1e-9, `${from} ${to}`);
      }
  }
});

/** A string: its overtones can be louder than the note itself. */
function playString(frequency, sampleRate = 48_000, length = 4096) {
  return Float32Array.from({ length }, (_, index) => {
    const angle = (2 * Math.PI * frequency * index) / sampleRate;
    return (
      0.1 * Math.sin(angle) +
      0.2 * Math.sin(2 * angle) +
      0.1 * Math.sin(3 * angle)
    );
  });
}

test("the tuner hears every string of every instrument", () => {
  for (const note of new Set(Object.values(INSTRUMENTS).flat()))
    for (const rate of [44_100, 48_000])
      for (const cents of [-30, 0, 12]) {
        const frequency = frequencyOf(note + cents / 100);
        const heard = noteAt(findPitch(playString(frequency, rate), rate));
        assert.equal(heard.note, note, `${note} at ${rate}`);
        assert.ok(
          Math.abs(heard.cents - cents) <= 2,
          `${note}: ${heard.cents}`,
        );
      }
});

test("the tuner ignores silence and noise", () => {
  assert.equal(findPitch(new Float32Array(4096), 48_000), undefined);
  let seed = 1;
  const noise = Float32Array.from({ length: 4096 }, () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647 - 0.5;
  });
  assert.equal(findPitch(noise, 48_000), undefined);
});

test("tapping sets the tempo until there is a break", () => {
  let state = tap([], 1000);
  assert.equal(state.bpm, undefined);
  for (const now of [1500, 2010, 2500, 3000]) state = tap(state.taps, now);
  assert.equal(state.bpm, 120);
  assert.deepEqual(tap(state.taps, 9000), { taps: [9000], bpm: undefined });
  assert.equal(clampBpm(999), 240);
  assert.equal(tempoName(100), "Andante");
  assert.equal(tempoName(240), "Prestissimo");
});

test("each breath goes through its phases and ends with the exercise", () => {
  assert.deepEqual(breathAt("calm", 0), {
    phase: "in",
    isFull: true,
    length: 4,
    left: 4,
  });
  // There is nothing to hold in this rhythm.
  assert.equal(breathAt("calm", 4).phase, "out");
  assert.equal(breathAt("calm", 10).phase, "in");
  assert.deepEqual(breathAt("box", 13), {
    phase: "hold",
    isFull: false,
    length: 4,
    left: 3,
  });
  assert.equal(breathAt("sleep", 10.9).phase, "hold");
  for (const pattern of Object.keys(BREATHING)) {
    const seconds = breathingSeconds(pattern, 1);
    assert.ok(seconds >= 60 && seconds < 80);
    assert.equal(breathAt(pattern, seconds).phase, "in");
  }
});

test("a search for a game opens it", () => {
  for (const [query, id] of [
    ["tic tac toe", "ticTacToe"],
    ["Tic-Tac-Toe spielen", "ticTacToe"],
    ["play tictactoe online", "ticTacToe"],
    ["tic tac toe against the computer", "ticTacToe"],
    ["snake game", "snake"],
    ["play snake", "snake"],
    ["google snake", "snake"],
    ["Snake spielen kostenlos", "snake"],
    ["minesweeper", "minesweeper"],
    ["minesweeper online", "minesweeper"],
    ["memory game", "memory"],
    ["Memory spielen", "memory"],
  ])
    assert.deepEqual(findTool(query), { id }, query);
  for (const query of [
    "snake",
    "memory",
    "rattlesnake",
    "snake game python code",
    "minesweeper strategy",
    "tic tac toe rules",
    "memory foam",
    "play",
  ])
    assert.equal(findTool(query), undefined, query);
});

test("nobody beats the best player of tic-tac-toe", () => {
  const first = () => 0;
  /** Tries everything that X can do against the computer as O. */
  const play = (board) => {
    if (winningLine(board)) return board[winningLine(board)[0]];
    if (!freeCells(board).length) return "draw";
    if (nextMark(board) === "o")
      return play(placeMark(board, chooseCell(board, "impossible", first)));
    return freeCells(board).map((cell) => play(placeMark(board, cell)));
  };
  const results = new Set(play(EMPTY_BOARD).flat(Number.POSITIVE_INFINITY));
  assert.deepEqual([...results].sort(), ["draw", "o"]);
});

test("the medium player of tic-tac-toe takes a win and stops one", () => {
  const board = (text) =>
    [...text].map((mark) => (mark === "." ? undefined : mark));
  assert.equal(chooseCell(board("xx.oo...."), "medium", draw), 2);
  // O can finish its own line, or else it has to stop X.
  assert.equal(chooseCell(board("xx.oo...x"), "medium", draw), 5);
  assert.equal(chooseCell(board("xx.o....."), "medium", draw), 2);
  assert.ok(chooseCell(EMPTY_BOARD, "easy", draw) < 9);
});

test("a snake eats, grows and dies at the edge", () => {
  let game = newSnakeGame();
  for (let step = 0; step < 8; step += 1) game = stepSnake(game, () => 0);
  assert.equal(game.score, 1);
  assert.equal(game.snake.length, 4);
  assert.deepEqual(game.snake[0], [12, 7]);
  // The first free spot of the field.
  assert.deepEqual(game.food, [0, 0]);
  for (let step = 0; step < 4; step += 1) game = stepSnake(game, () => 0);
  assert.equal(game.isOver, false);
  const last = stepSnake(game, () => 0);
  assert.equal(last.isOver, true);
  assert.deepEqual(last.snake, game.snake);
  assert.equal(hasWonSnake(last), false);
});

test("a snake turns once in each step and never back into itself", () => {
  let game = newSnakeGame();
  assert.equal(turnSnake(game, "left"), game);
  assert.equal(turnSnake(game, "right"), game);
  // Two turns in a row are both kept.
  game = turnSnake(turnSnake(game, "up"), "left");
  game = stepSnake(game, () => 0);
  assert.deepEqual(game.snake[0], [4, 6]);
  game = stepSnake(game, () => 0);
  assert.deepEqual(game.snake[0], [3, 6]);
  assert.deepEqual(snakeLine(game, 0.5), [
    [3.5, 6],
    [4, 6],
    [4, 7],
    [3.5, 7],
  ]);
  // A long one runs into its own body, but not into the end of its tail.
  const square = {
    ...newSnakeGame(),
    snake: [
      [5, 5],
      [5, 6],
      [6, 6],
      [6, 5],
    ],
    turns: [],
    direction: "up",
  };
  const follow = turnSnake(square, "right");
  assert.equal(stepSnake(follow, () => 0).isOver, false);
  const longer = { ...follow, snake: [...follow.snake, [6, 4]] };
  assert.equal(stepSnake(longer, () => 0).isOver, true);
});

test("a snake that fills the field has won", () => {
  const spots = Array.from({ length: SNAKE_ROWS }, (_, y) =>
    Array.from({ length: SNAKE_COLUMNS }, (_, x) => [
      y % 2 ? SNAKE_COLUMNS - 1 - x : x,
      y,
    ]),
  ).flat();
  const [food, ...snake] = spots;
  const game = stepSnake(
    { ...newSnakeGame(), direction: "left", food, snake },
    () => 0,
  );
  assert.equal(game.snake.length, SNAKE_COLUMNS * SNAKE_ROWS);
  assert.equal(hasWonSnake(game), true);
});

test("the first click in minesweeper is never near a mine", () => {
  for (const { narrow, wide } of Object.values(MINE_SIZES))
    for (const size of [narrow, wide])
      for (const index of [0, 5, size.columns * size.rows - 1]) {
        const field = openCell(newMineField(size), index, draw);
        assert.equal(
          field.cells.filter(({ hasMine }) => hasMine).length,
          size.mines,
        );
        assert.notEqual(field.status, "lost");
        assert.equal(field.cells[index].near, 0);
        for (const near of cellsAround(field, index))
          assert.equal(field.cells[near].state, "open");
      }
});

test("minesweeper is won with every free cell and lost with one mine", () => {
  // Three mines in the first three cells of four rows with four cells.
  const size = { columns: 4, rows: 4, mines: 3 };
  const start = openCell(newMineField(size), 15, () => 0);
  assert.deepEqual(
    start.cells.map(({ hasMine, near }) => (hasMine ? "*" : near)).join(""),
    `***12321${"0".repeat(8)}`,
  );
  assert.equal(start.status, "playing");
  assert.equal(minesLeft(start), 3);

  // A flag keeps a cell closed.
  const flagged = toggleFlag(start, 0);
  assert.equal(minesLeft(flagged), 2);
  assert.equal(openCell(flagged, 0, draw), flagged);
  assert.equal(openCell(start, 0, draw).status, "lost");
  assert.equal(openCell(start, 0, draw).hit, 0);

  const won = openCell(start, 3, draw);
  assert.equal(won.status, "won");
  assert.equal(minesLeft(won), 0);
  assert.equal(toggleFlag(won, 0), won);

  // A number with all its flags opens the rest around it, right or wrong.
  const one = toggleFlag(start, 1);
  assert.equal(openCell(one, 6, draw), one);
  assert.equal(openCell(toggleFlag(one, 2), 6, draw).status, "won");
  assert.equal(openCell(toggleFlag(one, 3), 6, draw).status, "lost");
});

test("shuffling keeps all cards", () => {
  const cards = Array.from({ length: 52 }, (_, index) => index);
  const mixed = shuffled(cards);
  assert.notDeepEqual(mixed, cards);
  assert.deepEqual(
    mixed.toSorted((a, b) => a - b),
    cards,
  );
  assert.deepEqual(
    shuffled([1, 2, 3], (count) => count - 1),
    [3, 2, 1],
  );
});
