const CALCULATOR_FUNCTIONS = new Set([
  "abs",
  "exp",
  "factorial",
  "gcd",
  "lcm",
  "log",
  "log1p",
  "log2",
  "log10",
  "mod",
  "nthRoot",
  "pow",
  "round",
  "sign",
  "sqrt",
]);

const CALCULATOR_CONSTANTS = new Set(["e", "pi"]);
const CALCULATOR_OPERATORS = new Set(["+", "-", "*", "/", "^", "%", "!"]);
const CALCULATOR_QUERY_MAX_LENGTH = 256;

function isDigit(character: string | undefined) {
  return character !== undefined && character >= "0" && character <= "9";
}

function isIdentifierStart(character: string | undefined) {
  return (
    character !== undefined &&
    ((character >= "a" && character <= "z") ||
      (character >= "A" && character <= "Z") ||
      character === "_")
  );
}

function isIdentifierPart(character: string | undefined) {
  return isIdentifierStart(character) || isDigit(character);
}

function skipWhitespace(expression: string, start: number) {
  let index = start;

  while (/\s/u.test(expression[index] ?? "")) {
    index += 1;
  }

  return index;
}

function consumeNumber(expression: string, start: number) {
  let index = start;

  if (expression[index] === ".") {
    index += 1;
  } else {
    while (isDigit(expression[index])) {
      index += 1;
    }

    if (expression[index] === ".") {
      index += 1;
    }
  }

  while (isDigit(expression[index])) {
    index += 1;
  }

  if (expression[index] !== "e" && expression[index] !== "E") {
    return index;
  }

  let exponentIndex = index + 1;

  if (expression[exponentIndex] === "+" || expression[exponentIndex] === "-") {
    exponentIndex += 1;
  }

  if (!isDigit(expression[exponentIndex])) {
    return index;
  }

  while (isDigit(expression[exponentIndex])) {
    exponentIndex += 1;
  }

  return exponentIndex;
}

export function looksLikeCalculatorExpression(query: string) {
  const expression = query.trim();

  if (
    expression.length === 0 ||
    expression.length > CALCULATOR_QUERY_MAX_LENGTH
  ) {
    return false;
  }

  let hasValue = false;
  let index = 0;
  let parenthesisDepth = 0;

  while (index < expression.length) {
    const character = expression[index];

    if (/\s/u.test(character)) {
      index += 1;
      continue;
    }

    if (
      isDigit(character) ||
      (character === "." && isDigit(expression[index + 1]))
    ) {
      hasValue = true;
      index = consumeNumber(expression, index);
      continue;
    }

    if (isIdentifierStart(character)) {
      const identifierStart = index;
      index += 1;

      while (isIdentifierPart(expression[index])) {
        index += 1;
      }

      const identifier = expression.slice(identifierStart, index);

      if (CALCULATOR_CONSTANTS.has(identifier)) {
        hasValue = true;
        continue;
      }

      if (!CALCULATOR_FUNCTIONS.has(identifier)) {
        return false;
      }

      const nextTokenIndex = skipWhitespace(expression, index);

      if (expression[nextTokenIndex] !== "(") {
        return false;
      }

      hasValue = true;
      continue;
    }

    if (character === "(") {
      parenthesisDepth += 1;
      index += 1;
      continue;
    }

    if (character === ")") {
      parenthesisDepth -= 1;

      if (parenthesisDepth < 0) {
        return false;
      }

      index += 1;
      continue;
    }

    if (character === ",") {
      if (parenthesisDepth === 0) {
        return false;
      }

      index += 1;
      continue;
    }

    if (CALCULATOR_OPERATORS.has(character)) {
      index += 1;
      continue;
    }

    return false;
  }

  return hasValue && parenthesisDepth === 0;
}

/**
 * Numbers people search for that also parse as arithmetic. Ranges such as
 * "10-5" stay calculations.
 */
const NUMBER_LOOKUPS = [
  // A single number with a sign or in parentheses: "+49", "-1,5", "(42)".
  /^[\s()+-]*[\d.,]+[\s()]*$/u,
  // International and US phone numbers: "+49 (89) 123456", "(555) 123-4567".
  /^\+[\d\s()/.-]+$/u,
  /^(?:\d{1,3}[\s-]?)?\(\d{2,5}\)[\s-]?\d{3,}(?:[\s/-]\d+)*$/u,
  // Any leading zero except in an exponent: "030/123456", "08/15".
  /(?<![\d.,]|\de[+-]?)0\d/iu,
  // ISO dates, ISBNs, hyphenated phone numbers and year ranges.
  /^\d+(?:-\d+){2,}$/u,
  /^\d{4}-\d{1,4}$/u,
  // Dates with slashes: "12/25/2026", "2026/12/25".
  /^\d{1,2}\/\d{1,2}\/\d{4}$/u,
  /^\d{4}\/\d{1,2}\/\d{1,2}$/u,
];

/**
 * "9/11", "24/7" or "1/2" can be calculated, but are more often a date or an
 * expression. The browser shows the result, the search engines the rest.
 */
export const SMALL_FRACTION = /^\d{1,2}\/\d{1,2}$/u;

export function isNumberLookup(query: string) {
  return NUMBER_LOOKUPS.some((pattern) => pattern.test(query));
}

/**
 * Drops the binary rounding noise of doubles (0.1 + 0.2) and never prints
 * digits a double cannot hold. Undefined for overflows and undefined results.
 */
export function formatCalculatedNumber(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  if (Number.isSafeInteger(value)) {
    return String(value);
  }

  if (Number.isInteger(value)) {
    return Number(value.toPrecision(14)).toExponential();
  }

  // Large fractions need the extra digit for their integer part.
  return String(Number(value.toPrecision(Math.abs(value) < 1e6 ? 14 : 15)));
}
