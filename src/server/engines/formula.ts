// Formulas in an engine's answer: they arrive as LaTeX and are shown as
// MathML, which browsers can lay out themselves.

import temml from "temml";

import type { MathNode } from "../../features/search/types.ts";
import type { AnyNode } from "./html.ts";
import { isElement, isText, parseFirstElement } from "./html.ts";

/** Longer than any formula in a text; keeps the work per formula small. */
const MAX_LATEX = 2_000;

const MATH_TAGS = new Set([
  "menclose",
  "mfrac",
  "mi",
  "mmultiscripts",
  "mn",
  "mo",
  "mover",
  "mpadded",
  "mphantom",
  "mprescripts",
  "mroot",
  "mrow",
  "ms",
  "mspace",
  "msqrt",
  "mstyle",
  "msub",
  "msubsup",
  "msup",
  "mtable",
  "mtd",
  "mtext",
  "mtr",
  "munder",
  "munderover",
]);
/** What the layout depends on. No styles, classes or links. */
const MATH_ATTRIBUTES = new Set([
  "accent",
  "columnalign",
  "displaystyle",
  "fence",
  "form",
  "height",
  "largeop",
  "linethickness",
  "lspace",
  "movablelimits",
  "rspace",
  "scriptlevel",
  "stretchy",
  "voffset",
  "width",
]);

function readNodes(nodes: AnyNode[]): MathNode[] {
  return nodes.flatMap((node): MathNode[] => {
    if (isText(node)) return node.data ? [node.data] : [];
    if (!isElement(node)) return [];

    const content = readNodes(node.children);
    if (!MATH_TAGS.has(node.name)) return content;

    const attributes = Object.entries(node.attribs).filter(
      ([name, value]) =>
        MATH_ATTRIBUTES.has(name) && /^[\w.%-]{1,20}$/u.test(value),
    );
    return [[node.name, Object.fromEntries(attributes), ...content]];
  });
}

/** Undefined for what is not a formula after all, or an unknown command. */
export function readFormula(latex: string): MathNode[] | undefined {
  if (!latex.trim() || latex.length > MAX_LATEX) return undefined;

  try {
    const markup = temml.renderToString(latex, {
      maxExpand: 100,
      maxSize: [10, 10],
      throwOnError: true,
      trust: false,
    });
    const math = parseFirstElement(markup);
    return math ? readNodes(math.children) : undefined;
  } catch {
    return undefined;
  }
}
