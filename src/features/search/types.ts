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

/** The weather at one time, in both systems of units. */
export type WeatherMoment = {
  /** Degrees Celsius and Fahrenheit. */
  c: number;
  f: number;
  /** Chance of rain or snow, in percent. */
  rain: number;
  /** Speed of the wind. */
  kmh: number;
  mph: number;
  /** What the sky looks like, for example "mostly_cloudy_night". */
  sky?: string;
};

export type WeatherDay = {
  name: string;
  condition?: string;
  sky?: string;
  high: Pick<WeatherMoment, "c" | "f">;
  low: Pick<WeatherMoment, "c" | "f">;
};

export type WeatherCard = {
  kind: "weather";
  place?: string;
  /** Day and time there, for example "Thursday 5:00 AM". */
  time?: string;
  condition?: string;
  humidity?: number;
  now: WeatherMoment;
  days: WeatherDay[];
  /** The day that was asked for, as a position in `days`. */
  selected: number;
  /** One after the other. `day` is a position in `days`. */
  hours: (WeatherMoment & { day: number; hour: number })[];
  warnings: { title: string; area?: string; source?: string; text?: string }[];
};

/** How a price has changed over a day or a month. */
export type PriceChart = {
  lines: {
    /** Where on the time axis, from 0 to 1, and the price there. */
    points: [at: number, price: number][];
    /** Set for prices from before or after the hours of the exchange. */
    isOutside?: true;
  }[];
  times: { at: number; label: string }[];
  prices: { price: number; label: string }[];
  /**
   * What the time axis starts and ends with: minutes after midnight, or days
   * since 1970.
   */
  span?: { unit: "minute" | "day"; from: number; to: number };
  /** What it cost at the end of the day before. */
  previousClose?: number;
  /** For example "1 month". */
  period?: string;
};

export type PriceChange = {
  amount?: string;
  percent: string;
  trend: "up" | "down" | "flat";
};

/** What a share, an index or a coin costs. Numbers are as Google wrote them. */
export type PriceCard = {
  kind: "price";
  name: string;
  /** The exchange and the name there, for example "NASDAQ: AAPL". */
  symbol?: string;
  price: string;
  currency?: string;
  change?: PriceChange & { period?: string };
  /** For example "Closed: Dec 30, 10:59 PM EST". */
  time?: string;
  /** What is paid outside the hours of the exchange. */
  outside?: { label: string; price: string; change?: PriceChange };
  facts: { label: string; value: string }[];
  chart?: PriceChart;
};

/** An amount of money in another currency. */
export type ExchangeCard = {
  kind: "exchange";
  amount: number;
  from: string;
  to: string;
  /** What one unit of `from` is worth in `to`. */
  rate: number;
  time?: string;
  /** Who says so, for example "Morningstar". */
  source?: string;
  chart?: PriceChart;
};

/** What time it is somewhere. The browser keeps the clock running. */
export type ClockCard = { kind: "clock"; zone: string; place: string };

/** A short answer such as a date or the result of a calculation. */
export type FactCard = {
  kind: "fact";
  /** What it is the answer to, for example "Easter · Date (2027)". */
  title?: string;
  value: string;
  notes: string[];
};

export type Translation = {
  language?: string;
  /** Code of the language, for example "ja". */
  code?: string;
  text: string;
  /** How to say it, for example "Ohayō". */
  sound?: string;
};

export type TranslationCard = {
  kind: "translation";
  from: Translation;
  to: Translation;
  /** From a dictionary, by part of speech. */
  words: { type: string; entries: { text: string; meanings: string }[] }[];
};

/** A finished answer that a search engine shows instead of links. */
export type AnswerCard =
  | WeatherCard
  | PriceCard
  | ExchangeCard
  | ClockCard
  | FactCard
  | TranslationCard;

/** A line of /api/answer. */
export type AiAnswerUpdate = AiAnswer &
  /** In one line at most, if the search was too early for them. */
  Partial<SearchExtras>;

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
  /** Only on the first page, like the info boxes. */
  cards: AnswerCard[];
  /** At most one so far. */
  infoboxes: InfoBox[];
  providerFailures: SearchProviderFailure[];
  hasMore: boolean;
  nextPageCursor?: string;
};

/** What an engine shows besides its results. */
export type SearchExtras = Pick<SearchResponse, "cards" | "infoboxes">;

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
