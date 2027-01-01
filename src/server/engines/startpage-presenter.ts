import { EngineBlockedError, EngineParseError } from "./types.ts";

type Section = {
  display_type: string;
  results?: Record<string, unknown>[];
};

type Presenter = {
  regions?: { mainline?: Section[] };
  pagination?: { current: number; pages?: { number: number }[] };
  pagination_backends?: unknown;
};

/** Startpage renders media search data as a JSON argument. Do not execute scripts. */
export function readPresenter(
  html: string,
  kind: "Images" | "Videos" | "News",
) {
  const marker = `React.createElement(UIStartpage.AppSerp${kind},`;
  const offset = html.indexOf(marker);
  if (offset < 0)
    throw new EngineParseError("startpage", `Missing ${kind} data`);
  // Only parse the argument, ignoring any following JS or markup on the same line.
  const start = html.indexOf("{", offset + marker.length);
  let depth = 0;
  let quoted = false;
  let end = -1;
  for (let i = start; i >= 0 && i < html.length; i++) {
    const c = html[i];
    if (quoted && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') {
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (c === "{") depth++;
    if (c === "}" && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  if (end < 0)
    throw new EngineParseError("startpage", `Incomplete ${kind} data`);
  let presenter: Presenter;
  try {
    presenter = JSON.parse(html.slice(start, end)).render.presenter;
  } catch {
    throw new EngineParseError("startpage", `Invalid ${kind} data`);
  }
  const sections = presenter?.regions?.mainline;
  if (!Array.isArray(sections))
    throw new EngineParseError("startpage", `Missing ${kind} sections`);
  let empty = sections.length === 0;
  for (const section of sections) {
    switch (section?.display_type) {
      case "notice-noresults-blocked":
        throw new EngineBlockedError("startpage", {
          kind: "forbidden",
          detail: `${kind} results blocked`,
        });
      case "notice-noresults-retry":
        throw new EngineParseError(
          "startpage",
          `${kind} temporarily unavailable`,
        );
      case "notice-noresults-empty":
        empty = true;
    }
  }
  const pagination = presenter.pagination;
  const hasMore =
    Array.isArray(pagination?.pages) &&
    pagination.pages.some(
      (p) => Number(p?.number) > Number(pagination.current),
    );
  const backends = presenter.pagination_backends;
  return {
    sections,
    hasMore,
    empty,
    /** The sources that later pages come from; undefined if not told. */
    backends: Array.isArray(backends) ? backends : undefined,
  };
}
