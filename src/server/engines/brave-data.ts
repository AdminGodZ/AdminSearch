// Brave's pages carry their results as a JavaScript object literal. It is read
// as data, by field name, so a field that Brave adds or moves changes nothing.
// Strings go through JSON.parse; the page is never executed.

/** Deeper values are left out: results need five levels. */
const MAX_DEPTH = 8;
const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/iu;

type Values = Map<string, unknown>;
export type BraveRecord = Record<string, unknown>;

/** Index of the quote that ends the string starting at `start`. */
function closingQuote(source: string, start: number) {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length && source[i] !== quote) {
    i += source[i] === "\\" ? 2 : 1;
  }
  return i;
}

/**
 * Splits what is inside the brackets that open at `open` at its top-level
 * commas. Undefined when the brackets are not balanced.
 */
function splitBrackets(source: string, open: number) {
  const parts: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") i = closingQuote(source, i);
    else if (c === "{" || c === "[" || c === "(") depth++;
    else if (c === "}" || c === "]" || c === ")") {
      depth--;
      if (depth === 0) {
        const last = source.slice(start, i);
        if (last.trim()) parts.push(last);
        return { parts, end: i };
      }
    } else if (c === "," && depth === 1) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  return;
}

/**
 * The value of a literal. Names are looked up in `shared`; anything that is
 * not plain data (`void 0`, `new Date(0)`) becomes undefined.
 */
function readLiteral(source: string, shared: Values, depth = 0): unknown {
  const text = source.trim();
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text);
    } catch {
      return;
    }
  }
  if (text.startsWith("{") || text.startsWith("[")) {
    const parts = depth < MAX_DEPTH ? splitBrackets(text, 0)?.parts : undefined;
    if (!parts) return;
    if (text.startsWith("["))
      return parts.map((part) => readLiteral(part, shared, depth + 1));
    return Object.fromEntries(
      parts.flatMap((part) => {
        const name = /^\s*(?:"([^"\\]+)"|([\w$]+))\s*:/u.exec(part);
        return name
          ? [
              [
                name[1] ?? name[2],
                readLiteral(part.slice(name[0].length), shared, depth + 1),
              ],
            ]
          : [];
      }),
    );
  }
  if (text === "true" || text === "false") return text === "true";
  if (text === "null") return null;
  if (NUMBER.test(text)) return Number(text);
  return shared.get(text);
}

/**
 * Values that occur more than once can be written only once: the data is then
 * the body of a function that takes them as arguments,
 * `(function(a,b){return {…}}("…","…"))`. Maps their names to the values.
 */
function sharedValues(html: string, at: number): Values {
  const values: Values = new Map();
  const start = html.lastIndexOf("(function(", at);
  if (start < 0) return values;
  const names = splitBrackets(html, start + "(function".length);
  if (!names || html[names.end + 1] !== "{") return values;
  const body = splitBrackets(html, names.end + 1);
  if (!body || body.end < at || html[body.end + 1] !== "(") return values;
  const given = splitBrackets(html, body.end + 1);
  given?.parts.forEach((part, index) => {
    const name = names.parts[index]?.trim();
    if (name) values.set(name, readLiteral(part, new Map()));
  });
  return values;
}

/** A nested object; empty when the value is something else. */
export function braveRecord(value: unknown): BraveRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as BraveRecord)
    : {};
}

export function braveString(value: unknown) {
  return typeof value === "string" ? value : undefined;
}

/**
 * The results of a Brave page of the given type and the data of its query.
 * Undefined when the page holds no such list.
 */
export function readBraveResults(
  html: string,
  type: "images" | "videos" | "search",
) {
  const marker = "response:{";
  let at = html.indexOf(marker);
  while (at >= 0) {
    const open = at + marker.length - 1;
    const body = splitBrackets(html, open);
    if (!body) return;
    const response = braveRecord(
      readLiteral(html.slice(open, body.end + 1), sharedValues(html, at)),
    );
    // A web page has one list per kind of result; "web" holds the links.
    const list = type === "search" ? braveRecord(response.web) : response;
    if (list.type === type && Array.isArray(list.results)) {
      return {
        query: braveRecord(response.query),
        rows: list.results.map(braveRecord),
      };
    }
    at = html.indexOf(marker, body.end);
  }
  return;
}
