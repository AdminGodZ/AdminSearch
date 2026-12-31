export type SearchTab = "all" | "images" | "videos" | "news";

export type SearchRequest = {
  cursor?: string;
  q: string;
  tab: SearchTab;
  page: number;
  language?: string;
  timeRange?: "day" | "month" | "year";
  safeSearch?: 0 | 1 | 2;
};

export type SearchResult = {
  id: string;
  kind: "web" | "image" | "video";
  title: string;
  url: string;
  /**
   * Set when the engine keeps the address to itself. This path on
   * AdminSearch leads there; `url` is only what the engine shows of it.
   */
  openUrl?: string;
  displayUrl?: string;
  snippet?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  author?: string;
  duration?: string;
  publishedAt?: string;
  source?: string;
  imageSource?: string;
  resolution?: string;
  views?: string;
  engine?: string;
  engines?: string[];
};

/** Part of a formula: text, or an element of MathML with its content. */
export type MathNode =
  | string
  | [tag: string, attributes: Record<string, string>, ...content: MathNode[]];

/** A piece of text in an AI answer. The numbers point into its `sources`. */
export type AnswerSpan =
  | {
      text: string;
      bold?: true;
      italic?: true;
      code?: true;
      /** The sentence that answers the question. */
      mark?: true;
      link?: number;
    }
  | { cites: number[] }
  | {
      math: MathNode[];
      /** The same formula to read out or copy. */
      latex: string;
      /** Stands on a line of its own. */
      block?: true;
    };

export type AnswerBlock =
  | { type: "paragraph"; content: AnswerSpan[] }
  | { type: "heading"; level: 3 | 4; content: AnswerSpan[] }
  | { type: "list"; ordered: boolean; items: AnswerBlock[][] }
  | { type: "table"; head: AnswerSpan[][]; rows: AnswerSpan[][][] }
  | { type: "code"; language?: string; text: string };

export type AnswerSource = Pick<SearchResult, "title" | "url" | "openUrl"> & {
  /** What the site calls itself, for example "NASA Space Place". */
  site?: string;
};

/** What a search engine's AI writes about a search. */
export type AiAnswer = {
  id: string;
  /**
   * "waiting" until the engine tells whether there is an answer at all, then
   * "writing" until it is "done", or "incomplete" if it breaks off. "none"
   * if there is nothing to show.
   */
  state: "waiting" | "writing" | "done" | "incomplete" | "none";
  blocks: AnswerBlock[];
  sources: AnswerSource[];
};

export type SearchProviderFailure = {
  engine: string;
  reason: string;
};

export type SearchResponse = {
  query: string;
  tab: SearchTab;
  page: number;
  totalResults?: number;
  requestDurationMs?: number;
  /** Local answers involving time, randomness or the caller must not be persisted. */
  transient?: boolean;
  noEngines?: boolean;
  results: SearchResult[];
  suggestions: string[];
  /** What a misspelled query was probably meant to be. */
  correction?: string;
  answers: string[];
  aiAnswer?: AiAnswer;
  /** Reserved for API clients reading older responses. */
  infoboxes: never[];
  providerFailures: SearchProviderFailure[];
  hasMore: boolean;
  nextPageCursor?: string;
};

export type InitialSearchResult =
  | {
      status: "success";
      requestKey: string;
      data: SearchResponse;
    }
  | {
      status: "error";
      requestKey: string;
      message: string;
    };
