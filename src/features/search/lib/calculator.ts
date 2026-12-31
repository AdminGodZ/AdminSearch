import {
  absDependencies,
  addDependencies,
  create,
  divideDependencies,
  eDependencies,
  evaluateDependencies,
  expDependencies,
  factorialDependencies,
  gcdDependencies,
  lcmDependencies,
  log1pDependencies,
  log2Dependencies,
  log10Dependencies,
  logDependencies,
  modDependencies,
  multiplyDependencies,
  nthRootDependencies,
  piDependencies,
  powDependencies,
  roundDependencies,
  signDependencies,
  sqrtDependencies,
  subtractDependencies,
  unaryMinusDependencies,
  unaryPlusDependencies,
} from "mathjs/number";
import { formatCalculatedNumber } from "./calculator-query.ts";

/** "log(100)" is 2 as on a calculator, not the natural logarithm. */
function log(value: number, base = 10) {
  return base === 10 ? Math.log10(value) : Math.log(value) / Math.log(base);
}

const calculator = create({
  ...absDependencies,
  ...addDependencies,
  ...divideDependencies,
  ...eDependencies,
  ...evaluateDependencies,
  ...expDependencies,
  ...factorialDependencies,
  ...gcdDependencies,
  ...lcmDependencies,
  ...log1pDependencies,
  ...log2Dependencies,
  ...log10Dependencies,
  ...logDependencies,
  ...modDependencies,
  ...multiplyDependencies,
  ...nthRootDependencies,
  ...piDependencies,
  ...powDependencies,
  ...roundDependencies,
  ...signDependencies,
  ...sqrtDependencies,
  ...subtractDependencies,
  ...unaryMinusDependencies,
  ...unaryPlusDependencies,
});

calculator.import({ log }, { override: true });

// Repeat the operands as typed: 150000, not 1.5e+5.
const OPERAND_FORMAT = { lowerExp: -7, upperExp: 16 };

export function calculateAnswer(query: string) {
  const expression = query.trim();

  if (!expression) {
    return undefined;
  }

  try {
    const node = calculator.parse(expression);
    const result = formatCalculatedNumber(node.evaluate());
    return result && `${node.toString(OPERAND_FORMAT)} = ${result}`;
  } catch {
    return undefined;
  }
}
