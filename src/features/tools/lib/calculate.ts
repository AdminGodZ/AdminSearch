export type AngleUnit = "degrees" | "radians";

type Options = {
  angles?: AngleUnit;
  /** The last result, for "Ans". */
  answer?: number;
  /** "de" writes 1.234,5 instead of 1,234.5. */
  locale?: string;
};

/** Other ways to write the same, first. */
const SIGNS: [RegExp, string][] = [
  [/[×·∙]/gu, "*"],
  [/÷/gu, "/"],
  [/[−–]/gu, "-"],
  [/\*\*/gu, "^"],
  [/²/gu, "^2"],
  [/³/gu, "^3"],
  [/∛/gu, " cbrt "],
  [/√/gu, " sqrt "],
  [/π/gu, " pi "],
];

const TOKEN =
  /\s*(\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|[a-z]+\d*|[-+*/^%!();,])/iuy;

/** Rounding would otherwise show: sin(180°) is not quite 0. */
function tidy(value: number) {
  return Math.abs(value) < 1e-15 ? 0 : Math.abs(value) > 1e15 ? NaN : value;
}

function factorial(value: number) {
  // 171! is more than a number can hold.
  if (!Number.isInteger(value) || value < 0 || value > 170) return NaN;
  let product = 1;
  for (let factor = 2; factor <= value; factor += 1) product *= factor;
  return product;
}

function modulo(value: number, divisor: number) {
  return ((value % divisor) + divisor) % divisor;
}

function gcd(one: number, other: number): number {
  return other ? gcd(other, one % other) : Math.abs(one);
}

function root(value: number, degree: number) {
  // Odd roots of negative numbers exist: the third one of -8 is -2.
  return value < 0 && degree % 2
    ? -((-value) ** (1 / degree))
    : value ** (1 / degree);
}

type Calculation = (...values: number[]) => number;

const FUNCTIONS: Record<string, { count: [number, number]; run: Calculation }> =
  {
    abs: { count: [1, 1], run: Math.abs },
    cbrt: { count: [1, 1], run: Math.cbrt },
    ceil: { count: [1, 1], run: Math.ceil },
    exp: { count: [1, 1], run: Math.exp },
    factorial: { count: [1, 1], run: factorial },
    floor: { count: [1, 1], run: Math.floor },
    gcd: { count: [2, 9], run: (...values) => values.reduce(gcd) },
    lcm: {
      count: [2, 9],
      run: (...values) =>
        values.reduce((one, other) => Math.abs(one * other) / gcd(one, other)),
    },
    ln: { count: [1, 1], run: Math.log },
    log: {
      count: [1, 2],
      run: (value, base) =>
        base === undefined
          ? Math.log10(value)
          : Math.log(value) / Math.log(base),
    },
    log10: { count: [1, 1], run: Math.log10 },
    log2: { count: [1, 1], run: Math.log2 },
    mod: { count: [2, 2], run: modulo },
    nthroot: { count: [2, 2], run: root },
    pow: { count: [2, 2], run: Math.pow },
    round: {
      count: [1, 2],
      run: (value, digits = 0) => {
        const scale = 10 ** digits;
        return (Math.sign(value) * Math.round(Math.abs(value) * scale)) / scale;
      },
    },
    sign: { count: [1, 1], run: Math.sign },
    sqrt: { count: [1, 1], run: Math.sqrt },
  };
const ANGLES: Record<string, Calculation> = {
  cos: Math.cos,
  sin: Math.sin,
  tan: Math.tan,
};
const ARC_ANGLES: Record<string, Calculation> = {
  arccos: Math.acos,
  acos: Math.acos,
  arcsin: Math.asin,
  asin: Math.asin,
  arctan: Math.atan,
  atan: Math.atan,
};
const HALF_TURN = 180;

/** Thousands without their marks, and a dot in front of the decimals. */
function readSeparators(text: string, locale: string | undefined) {
  if (locale === "de")
    // Dots that cannot group digits start the decimals: "1.5".
    return text
      .replace(/(?<![\d.,])[1-9]\d{0,2}(?:\.\d{3})+(?![\d.])/gu, (number) =>
        number.replaceAll(".", ""),
      )
      .replace(/(?<=\d),(?=\d)/gu, ".");
  // In "gcd(12,180)" they are two numbers.
  return /[a-z]\d*\s*\(/iu.test(text)
    ? text
    : text.replace(/(?<![\d.,])[1-9]\d{0,2}(?:,\d{3})+(?![\d,])/gu, (number) =>
        number.replaceAll(",", ""),
      );
}

function readTokens(text: string, locale: string | undefined) {
  let plain = readSeparators(text, locale);
  for (const [sign, name] of SIGNS) plain = plain.replace(sign, name);
  plain = plain.trim();

  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  let end = 0;
  for (let match = TOKEN.exec(plain); match; match = TOKEN.exec(plain)) {
    tokens.push(match[1].toLowerCase());
    end = TOKEN.lastIndex;
  }
  return end === plain.length ? tokens : [];
}

function startsValue(token: string | undefined) {
  return token !== undefined && /^[\d.a-z(]/u.test(token);
}

/**
 * What a calculation gives, or undefined if it is not one. A calculator's
 * rules: "100 + 10%" is 110, "log" has the base 10, and "2(3 + 4)" is 14.
 */
export function calculate(
  text: string,
  { angles = "radians", answer, locale }: Options = {},
): number | undefined {
  const tokens = readTokens(text, locale);
  let position = 0;
  const next = () => tokens[position];
  const take = (...expected: string[]) => {
    const isThere = expected.includes(next());
    if (isThere) position += 1;
    return isThere;
  };
  const fail = () => {
    throw new SyntaxError("Not a calculation");
  };

  function readSum(): number {
    let sum = readProduct().value;
    while (next() === "+" || next() === "-") {
      const sign = tokens[position++] === "+" ? 1 : -1;
      const { isPercent, value } = readProduct();
      sum += sign * (isPercent ? sum * value : value);
    }
    return sum;
  }

  function readProduct() {
    let { isPercent, value } = readSign();
    for (;;) {
      if (take("*")) value *= readSign().value;
      else if (take("/")) value /= readSign().value;
      else if (take("%")) value = modulo(value, readSign().value);
      // "2(3 + 4)" and "2 pi", but never two numbers next to each other.
      else if (startsValue(next()) && !/^[\d.]/u.test(next()))
        value *= readPower().value;
      else return { isPercent, value };
      isPercent = false;
    }
  }

  function readSign(): { isPercent: boolean; value: number } {
    if (take("-")) {
      const { isPercent, value } = readSign();
      return { isPercent, value: -value };
    }
    return take("+") ? readSign() : readPower();
  }

  function readPower() {
    const base = readWithSuffix();
    // From the right: 2^3^2 is 2^9.
    return take("^")
      ? { isPercent: false, value: base.value ** readSign().value }
      : base;
  }

  function readWithSuffix() {
    let value = readValue();
    let isPercent = false;
    for (;;) {
      if (take("!")) value = factorial(value);
      // In front of another value it is the rest of a division.
      else if (next() === "%" && !startsValue(tokens[position + 1])) {
        position += 1;
        value /= 100;
        isPercent = true;
      } else return { isPercent, value };
    }
  }

  function readValue(): number {
    const token = next();
    if (token === undefined) return fail();
    position += 1;
    if (/^[\d.]/u.test(token)) return Number(token);
    if (token === "(") {
      const value = readSum();
      return take(")") ? value : fail();
    }
    if (token === "pi") return Math.PI;
    if (token === "e") return Math.E;
    if (token === "ans") return answer ?? fail();
    return readFunction(token);
  }

  function readFunction(name: string): number {
    const values: number[] = [];
    if (take("(")) {
      do values.push(readSum());
      while (take(",", ";"));
      if (!take(")")) fail();
    } else if (name === "sqrt" || name === "cbrt") values.push(readValue());
    else fail();

    const scale = angles === "degrees" ? Math.PI / HALF_TURN : 1;
    if (Object.hasOwn(ANGLES, name) && values.length === 1)
      return tidy(ANGLES[name](values[0] * scale));
    if (Object.hasOwn(ARC_ANGLES, name) && values.length === 1)
      return ARC_ANGLES[name](values[0]) / scale;
    const known = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
    if (
      !known ||
      values.length < known.count[0] ||
      values.length > known.count[1]
    )
      return fail();
    return known.run(...values);
  }

  try {
    const value = readSum();
    return position === tokens.length && Number.isFinite(value)
      ? value
      : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
}

/** Takes the last sign away, or a whole name such as "sin(". */
export function dropLast(text: string) {
  return text.replace(/(?:[a-z]+|√)\(?$|.$/iu, "");
}

/** Closes what is still open, as calculators do: "sqrt(16" is sqrt(16). */
export function closeBrackets(text: string) {
  const open = text.split("(").length - text.split(")").length;
  return text + ")".repeat(Math.max(open, 0));
}

const SHOWN: Record<string, string> = {
  "*": " × ",
  "/": " ÷ ",
  "+": " + ",
  "-": " − ",
  ans: "Ans",
  pi: "π",
  sqrt: "√",
};

/** How a calculation is shown: "2 × (3 + 4)". */
export function describe(text: string, locale?: string) {
  const tokens = readTokens(text, locale);
  return tokens
    .map((token, index) => {
      const before = tokens[index - 1];
      const isAfterValue =
        before !== undefined && /^(?:[\d.)!%]|pi$|e$|ans$)/u.test(before);
      if (/^[\d.]/u.test(token))
        return locale === "de" ? token.replace(".", ",") : token;
      if (token === "," || token === ";") return locale === "de" ? "; " : ", ";
      if (token === "%" && startsValue(tokens[index + 1])) return " mod ";
      if ("+-".includes(token) && !isAfterValue)
        return token === "-" ? "−" : token;
      // "2 sin(1)", but "2π".
      const isName = /^[a-z]{2,}/u.test(token) && !(token in SHOWN);
      return (isName && isAfterValue ? " " : "") + (SHOWN[token] ?? token);
    })
    .join("");
}
