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

/** A piece of a fact in an info box. */
export type InfoBoxText = {
  text: string;
  /** What to search for to learn more about this piece. */
  query?: string;
  /** The telephone number that it is, without spaces. */
  phone?: string;
};

export type InfoBoxFact = { label: string; value: InfoBoxText[] };

export type InfoBoxPicture = {
  /** The picture itself, as a "data:" address. */
  data: string;
  width: number;
  height: number;
};

/** A page on another site, for example Wikipedia or Instagram. */
export type InfoBoxPage = Partial<Pick<SearchResult, "url" | "openUrl">> & {
  site: string;
};

/** What a search engine knows about the person, place or thing searched for. */
export type InfoBox = {
  title: string;
  /** What it is, for example "Mountain in Europe". */
  subtitle?: string;
  /** What people on Google think of a place, from 1 to 5. */
  rating?: { value: string; count: string };
  description?: string;
  /** Where the description is from; without an address if it is unknown. */
  source?: InfoBoxPage;
  /** `url` is the page that shows it. */
  picture?: InfoBoxPicture & { url?: string };
  facts: InfoBoxFact[];
  /** Its own pages in social networks. */
  profiles: InfoBoxPage[];
};

/** A line of /api/answer. */
export type AiAnswerUpdate = AiAnswer & {
  /** In one line at most, if the search was too early for it. */
  infoBox?: InfoBox;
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
  /** At most one so far, on the first page. */
  infoboxes: InfoBox[];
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
