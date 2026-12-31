// Putting the markup of Google's AI answer together (google-answer.ts reads
// it). It arrives in one of two ways:
//
// - For common questions it is part of the results page. The beginning stands
//   where a visitor sees it; scripts at the end of the page add the rest to
//   elements that are still empty.
// - For other questions the page asks for it once it is open, and Google sends
//   it while it is being written: markup in pieces, each preceded by its
//   length, for places that an earlier piece has left open.

const ID = /^[\w-]{1,100}$/u;
const SCRIPT_FILL =
  /(?:\{id:'([\w-]+)'\},function\(\)\{jsl\.dh\(this\.id|jsl\.dh\('([\w-]+)'),'/gu;

const ESCAPES: Record<string, string> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

/** Reads the string that a script starts at `start`, up to its quote. */
function readScriptString(text: string, start: number) {
  let end = start;

  while (end < text.length && text[end] !== "'") {
    end += text[end] === "\\" ? 2 : 1;
  }

  // Cut off: the page is still loading.
  if (end >= text.length) return undefined;

  return text
    .slice(start, end)
    .replace(
      /\\(?:x([\da-f]{2})|u([\da-f]{4})|([\s\S]))/giu,
      (_, hex?: string, unicode?: string, character = "") =>
        hex || unicode
          ? String.fromCharCode(Number.parseInt(hex ?? unicode ?? "", 16))
          : (ESCAPES[character] ?? character),
    );
}

/**
 * Puts every piece into the element whose id it belongs to. Pieces can
 * contain the places of others. An id belongs to one element only, so each
 * piece is used once.
 */
function fillElements(
  markup: string,
  pieces: ReadonlyMap<string, string>,
  used = new Set<string>(),
): string {
  return markup.replace(/ id="([\w-]+)"[^>]*>/gu, (tag, id: string) => {
    const piece = pieces.get(id);
    if (!piece || used.has(id)) return tag;
    used.add(id);
    return tag + fillElements(piece, pieces, used);
  });
}

/** The markup from `marker` on, with what the scripts of the page add. */
export function completePageAnswer(page: string, marker: string) {
  const position = page.indexOf(marker);

  if (position < 0) return undefined;

  const pieces = new Map<string, string>();

  for (const match of page.slice(position).matchAll(SCRIPT_FILL)) {
    const piece = readScriptString(
      page,
      position + match.index + match[0].length,
    );
    const id = match[1] ?? match[2];
    if (id && piece !== undefined) pieces.set(id, piece);
  }

  return fillElements(page.slice(page.lastIndexOf("<", position)), pieces);
}

/**
 * Puts an answer together that is still being written. The stream is a list
 * of "<length in hex>;<text>", in pairs of what to do and with what.
 */
export function createAnswerStream() {
  const places = new Map([["default", ""]]);
  let place = "default";
  let action: string | undefined;
  let unread = "";

  const write = (markup: string) => {
    places.set(place, (places.get(place) ?? "") + markup);
  };
  const apply = (value: string) => {
    if (action === "") write(value);
    if (!ID.test(value)) return;
    if (action === "write_to_target_document") place = value;
    if (action === "placeholder") {
      write(`<div style="display: contents" id="${value}"></div>`);
    }
  };

  return {
    add(text: string) {
      unread += text;

      for (;;) {
        const length = /^([\da-f]{1,7});/u.exec(unread);
        const start = length?.[0].length ?? 0;
        const end = start + Number.parseInt(length?.[1] ?? "", 16);

        // Not a length either: Google changed the format.
        if (!(unread.length >= end)) return;

        const value = unread.slice(start, end);
        unread = unread.slice(end);

        if (action === undefined) {
          action = value;
        } else {
          apply(value);
          action = undefined;
        }
      }
    },
    /** The markup from `marker` on, as far as it has arrived. */
    read(marker: string) {
      const markup = fillElements(places.get("default") ?? "", places);
      const position = markup.indexOf(marker);
      return position < 0
        ? undefined
        : markup.slice(markup.lastIndexOf("<", position));
    },
  };
}
