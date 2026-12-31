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
  rating?: ResultRating;
  /** For example "$40.00", "In stock" and "30-day returns". */
  facts?: string[];
  /** The best answer in a forum. */
  quote?: string;
  /** A small picture as a "data:" address, or its address on this app. */
  picture?: string;
  /** Pages of the same site that belong to this one. */
  links?: ResultLink[];
};

/** What people think of it: "4.7", "8.7/10" or "93%", as the engine has it. */
export type ResultRating = {
  value: string;
  /** How many of them, for example "2,193" or "1.6K". */
  count?: string;
  /** Of what, if not of the page: "store rating". */
  about?: string;
};

/** Another page of the site that a result is on. */
export type ResultLink = Pick<
  SearchResult,
  "facts" | "openUrl" | "snippet" | "title" | "url"
>;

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
  | { type: "code"; language?: string; text: string }
  /** The word that is explained, and how it is spoken. */
  | { type: "word"; text: string; phonetic?: string; sound?: string };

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
  /** What to look for on a map, if it is an address. */
  place?: string;
  /** Whether it says that a place is open right now, or that it is not. */
  isOpen?: boolean;
};

/** When a place is open on one day. */
export type OpeningDay = {
  name: string;
  /** For example "10 AM–6 PM", or "Closed". */
  times: string[];
  /** For example the name of a holiday. */
  notes: string[];
};

export type InfoBoxFact = {
  label: string;
  value: InfoBoxText[];
  /** The opening hours from today on, if the fact is about them. */
  days?: OpeningDay[];
};

/** How many people are usually at a place. */
export type BusyTimes = {
  /** `level` goes up to 100. */
  days: {
    name: string;
    short: string;
    hours: { hour: number; level: number; text?: string }[];
  }[];
  /** A position in `days`. */
  today: number;
  /** Right now. */
  live?: { hour: number; level: number; text: string };
  /** For example "People typically spend 1–3 hours here". */
  stay?: string;
};

export type InfoBoxPicture = {
  /** The picture itself, as a "data:" address. */
  data: string;
  width: number;
  height: number;
};

/** A page on another site, for example Wikipedia or Netflix. */
export type SitePage = Partial<Pick<SearchResult, "url" | "openUrl">> & {
  site: string;
};

/** Where a film can be watched or a ticket be bought. */
export type SiteOffer<Page = SitePage> = {
  page: Page;
  /** For example "Subscription" or "From $3.99". */
  terms?: string;
  /** What it costs there, if the list is about that. */
  price?: string;
  /** A "data:" address, or one on this app. */
  logo?: string;
};

/**
 * One of the lists in a card. In the EU, Google has to show the lists of other
 * sites next to its own.
 */
export type SourcedList<Page = SitePage> = {
  /** Who made the list, with the address of the rest of it. */
  source?: Pick<SiteOffer<Page>, "logo" | "page">;
  /** What it is called if it is not from one site. */
  title?: string;
};

/** Offers for one purpose, for example "Where to watch". */
export type OfferGroup<Page = SitePage> = {
  /** Without one it is about watching a film. */
  title?: string;
  /** For example the dates that the prices are for. */
  notes: string[];
  offers: SiteOffer<Page>[];
};

/** A person or thing with a picture, which a search says more about. */
export type PictureItem = {
  name: string;
  note?: string;
  picture?: string;
  query: string;
};

/** What a search engine knows about the person, place or thing searched for. */
export type InfoBox<Page = SitePage> = {
  title: string;
  /** What it is, for example "Mountain in Europe". */
  subtitle?: string;
  /** What people on Google think of a place, from 1 to 5. */
  rating?: { value: string; count: string };
  /** What other sites think of a film, for example "8.7/10" on IMDb. */
  scores: { value: string; page: Page }[];
  description?: string;
  /** Where the description is from; without an address if it is unknown. */
  source?: Page;
  /** `url` is the page that shows it. */
  picture?: InfoBoxPicture & { url?: string };
  /** For example "Temporarily closed". */
  notice?: string;
  /** Its website, its menu and the like. */
  links: { label: string; page: Page }[];
  facts: InfoBoxFact[];
  /** What belongs to it, such as the cast of a film or the songs of a band. */
  lists: { title: string; items: PictureItem[]; isRows?: boolean }[];
  busy?: BusyTimes;
  /** Where to watch, read, book or buy it. */
  offers: OfferGroup<Page>[];
  /** What a place says about itself. */
  words?: { title: string; text: string };
  /** What people wrote about a place on Google, with stars from 1 to 5. */
  quotes: { text: string; stars: string }[];
  posts: {
    title?: string;
    text: string;
    /** For example "6 days ago". */
    notes: string[];
    link?: { label: string; page: Page };
  }[];
  /** Its own pages in social networks. */
  profiles: Page[];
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
export type RelatedPrice = {
  name: string;
  value: string;
  change?: PriceChange;
  query: string;
};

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
  /** Other prices that go up and down with it, such as an index. */
  related: RelatedPrice[];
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

/** One side of a match: a team, a player, a fighter. */
export type SportsTeam = {
  name: string;
  /** Its badge, flag or picture, as a position in `pictures` of the card. */
  badge?: number;
  /** Goals or points; in tennis one number for each set. */
  scores: string[];
  /** For example "(22 - 10)" or "Target 201". */
  detail?: string;
  isWinner?: true;
  redCards?: number;
};

export type SportsMatch = {
  teams: [SportsTeam, SportsTeam];
  /** When it starts, as an ISO time. */
  start?: string;
  /** Set if only the day is known so far. */
  isDayOnly?: true;
  /** The same in the words of Google, where the time is not known exactly. */
  when?: string;
  /** For example "FT", "Q4 - 01:27" or "Completed". */
  status?: string;
  isLive?: true;
  /** For example "Copa del Rey · Round of 16". */
  stage?: string;
  /** How it ended, for example "IND won by 17 runs". */
  note?: string;
  /** Points by quarter, period or inning. */
  parts?: { names: string[]; scores: [string[], string[]] };
  /** Who scored or was sent off, and when. `team` is a position in `teams`. */
  events?: { kind: "goal" | "redCard"; team: 0 | 1; text: string }[];
};

/** How a team did in one of its last matches; "none" if there was none. */
export type SportsForm = "win" | "draw" | "loss" | "none";

export type SportsTable = {
  /** For example "Group A" or "Goals". */
  title?: string;
  /** What the rows are, for example "Club". */
  label: string;
  columns: {
    label: string;
    /** What the label is short for. */
    name?: string;
    card?: "yellow" | "red";
    /** What the table is sorted by. */
    isMain?: true;
  }[];
  rows: {
    rank?: string;
    name: string;
    detail?: string;
    badge?: number;
    /** One for each column. */
    cells: string[];
    form?: SportsForm[];
    /** The team that was searched for. */
    isMarked?: true;
  }[];
};

export type SportsRace = Pick<
  SportsMatch,
  "start" | "when" | "stage" | "status"
> & {
  name: string;
  badge?: number;
  place?: string;
  /** Who came first, second and third. */
  podium?: SportsTable["rows"];
};

export type SportsSection =
  | {
      kind: "matches";
      /** For example "Women's Singles · Sat Jul 11". */
      title?: string;
      /** The match that was searched for. */
      lead?: SportsMatch;
      matches: SportsMatch[];
    }
  | ({ kind: "table" } & SportsTable)
  | { kind: "races"; races: SportsRace[] };

/** Whether nearly all of a picture is light or dark. */
export type PictureTone = "light" | "dark";

export type SportsPicture = {
  /** A "data:" address, or one of this site. */
  address: string;
  /** Set for a picture that would vanish on a background of the same tone. */
  tone?: PictureTone;
};

/** Matches, tables and races of a team, a player or a competition. */
export type SportsCard = {
  kind: "sports";
  title?: string;
  /** For example "1st in La Liga". */
  subtitle?: string;
  badge?: number;
  /** Each of them once. */
  pictures: SportsPicture[];
  sections: SportsSection[];
  /** Which time zone `when` is in, in the words of Google. */
  zone?: string;
  /** When this was read, as an ISO time; only set while a match is on. */
  asOf?: string;
};

/** Where a flight starts or lands. Times are the local ones. */
export type FlightStop = {
  /** The code of the airport, for example "ZRH". */
  code: string;
  city?: string;
  date?: string;
  /** The date that was planned, if it is another one now. */
  oldDate?: string;
  /** What the time is, for example "Estimated arrival". */
  label?: string;
  time?: string;
  /** The time that was planned, if it is another one now. */
  oldTime?: string;
  isLate?: true;
  terminal?: string;
  gate?: string;
};

export type FlightLeg = {
  /** When it starts, for example "9:00 PM". */
  time?: string;
  /** For example "QF 1". */
  number?: string;
  /** Where it goes, for example "to London". */
  to: string;
  code?: string;
  status?: string;
  isLate?: true;
  details?: {
    stops: [FlightStop, FlightStop];
    /** How much of the way is behind it, from 0 to 1. */
    progress: number;
    duration?: string;
    /** For example that the plane came late to this flight. */
    note?: string;
    /** When this is from, as an ISO time. */
    asOf?: string;
    source?: string;
  };
};

/** How a flight, or the last ones between two places, are doing on a day. */
export type FlightCard = {
  kind: "flight";
  /** For example "SWISS LX 15" or "Flight status". */
  title: string;
  /** For example "New York to Zürich". */
  subtitle?: string;
  day?: string;
  legs: FlightLeg[];
};

/** What flights between two places cost, by day and by airline. */
export type FaresCard<Page = SitePage> = {
  kind: "fares";
  title: string;
  from?: string;
  to?: string;
  /** When the trip starts and ends, for example "Thu, Feb 25". */
  dates: string[];
  /** For example "Economy" and "Round trip". */
  options: string[];
  calendar?: {
    days: {
      /** ISO dates. */
      from: string;
      to?: string;
      price: number;
      /** The price as Google wrote it, for example "CHF 453". */
      label: string;
    }[];
    /** The day that the offers are for, as a position in `days`. */
    selected?: number;
  };
  offers: {
    airline: string;
    /** A "data:" address. */
    logo?: string;
    duration?: string;
    stops?: string;
    /** For example "from CHF 184". */
    price: string;
    /** Its own website. */
    page?: Page;
  }[];
  /** For example how much another airport saves. */
  tip?: string;
};

export type TrainTrip<Page = SitePage> = {
  start: string;
  end: string;
  /** "+1" if it arrives on the next day. */
  later?: string;
  duration?: string;
  /** For example "2 changes". */
  changes?: string;
  /** Which trains, for example "EC 151". */
  trains?: string;
  /** For example "Fast". */
  tag?: string;
  price?: string;
  /** Where to book it. */
  page?: Page;
};

/** The trains that one site knows. */
export type TrainList<Page = SitePage> = SourcedList<Page> & {
  /** For example "Fastest" and "3h 11m". */
  facts: { label: string; value: string }[];
  trips: TrainTrip<Page>[];
};

export type TrainsCard<Page = SitePage> = {
  kind: "trains";
  title: string;
  /** For example the day and "One way". */
  notes: string[];
  lists: TrainList<Page>[];
  /** The railways themselves, with what the cheapest train costs. */
  operators?: OfferGroup<Page>;
};

export type RouteMeans =
  "drive" | "train" | "bus" | "transit" | "walk" | "cycle";

/** How to get from one place to another. */
export type RouteCard = {
  kind: "route";
  from: string;
  to: string;
  map?: InfoBoxPicture;
  ways: {
    name: string;
    means?: RouteMeans;
    duration?: string;
    distance?: string;
    /** For example "via A1", "Tolls" or "From $33 · One-way". */
    notes: string[];
  }[];
};

export type Earthquake = {
  /** For example "6.0". */
  magnitude: string;
  /** For example "39 miles from Sitia, Greece". */
  place: string;
  /** When it was, as an ISO time. */
  time?: string;
  /** The same in the words of Google, where the time is not known exactly. */
  when?: string;
  map?: InfoBoxPicture;
};

export type QuakesCard = {
  kind: "quakes";
  /** One that was strong and is not long ago. */
  lead?: Earthquake;
  quakes: Earthquake[];
  /** Which time zone `when` is in, in the words of Google. */
  zone?: string;
  /** Who measured them, for example "U.S. Geological Survey". */
  source?: string;
};

/** Where to watch a film or a series. */
export type WatchCard<Page = SitePage> = {
  kind: "watch";
  title: string;
  services: SiteOffer<Page>[];
};

export type Episode<Page = SitePage> = {
  /** For example "S1 E1 · Winter Is Coming". */
  title: string;
  /** For example "60 min · Apr 17, 2011". */
  note?: string;
  text?: string;
  /** A "data:" address. */
  picture?: string;
  services: SiteOffer<Page>[];
};

/** The episodes of a season. */
export type EpisodesCard<Page = SitePage> = {
  kind: "episodes";
  title: string;
  /** For example "Apr 17-Jun 19, 2011" and "10 episodes". */
  notes: string[];
  /** One without a query is the season on show. */
  seasons: { name: string; query?: string }[];
  episodes: Episode<Page>[];
  /** What to search for to see all of them, if these are just a few. */
  more?: string;
};

export type Cinema = {
  name: string;
  /** For example "900 m · Badenerstrasse 16, 8004 Zürich". */
  note?: string;
  shows: {
    /** For example "Dubbed in German" and "IMAX". */
    notes: string[];
    /** For example "8:15 PM". */
    times: string[];
  }[];
};

/** When cinemas show a film. */
export type ShowtimesCard = {
  kind: "showtimes";
  title: string;
  /** For example "Near Zürich". */
  place?: string;
  days: { name: string; cinemas: Cinema[] }[];
};

export type EventItem<Page = SitePage> = {
  /** For example "Nagoya, Japan" for a tour, else what it is. */
  title: string;
  /** What a calendar shows, for example "Jan", "4" and "2027". */
  month?: string;
  day?: string;
  year?: string;
  /** For example "Mon 7:00 PM" and "Vantelin Dome Nagoya". */
  notes: string[];
  /** For example "from $52". */
  price?: string;
  picture?: string;
  /** What to search for to learn more, if there are no tickets. */
  query?: string;
  tickets: SiteOffer<Page>[];
};

/** Concerts and the like, of an artist or in a city. */
export type EventsCard<Page = SitePage> = {
  kind: "events";
  title: string;
  events: EventItem<Page>[];
};

/** People or things with a picture each, for example a cast. */
export type GalleryCard = {
  kind: "gallery";
  title: string;
  items: PictureItem[];
};

/** One part of a spoken word. */
export type Syllable = {
  text: string;
  /** When it is spoken, in milliseconds from the start of the sound. */
  start: number;
  end: number;
  isStressed?: boolean;
};

/** How a word is spoken, for example in one country. */
export type Pronunciation = {
  /** For example "British pronunciation". */
  label?: string;
  sound: string;
  /** Empty if only the sound is known. */
  syllables: Syllable[];
};

export type PronunciationCard = {
  kind: "pronunciation";
  word: string;
  /** Which one is meant, for example "Ceremonial county in England". */
  note?: string;
  picture?: string;
  ways: Pronunciation[];
};

/** Animals and what they sound like. */
export type AnimalsCard = {
  kind: "animals";
  items: { name: string; picture?: string; sound: string }[];
};

/** Something else that people ask about the subject of the search. */
export type Question = {
  text: string;
  /** What it is about in a word or two, for example "History". */
  topic?: string;
};

/** Questions whose answers are only looked up when somebody wants to know. */
export type QuestionsCard = {
  kind: "questions";
  title: string;
  questions: Question[];
};

/** What there is to say about one of the questions. */
export type QuestionAnswer = {
  aiAnswer?: AiAnswer;
  /** The page that fits best. */
  result?: SearchResult;
  /** What people ask next. */
  questions: Question[];
};

/** A shop, a restaurant, a hotel or a sight in a list of places. */
export type PlaceItem<Page = SitePage> = {
  name: string;
  /** What people think of it, from 1 to 5, or for example "8.4/10". */
  rating?: { value: string; count?: string };
  /** What it is and how expensive, for example "Italian" and "€20–30". */
  notes: string[];
  address?: string;
  /** As written, and without spaces. */
  phone?: { text: string; number: string };
  /** For example "Closed · Opens 9 AM". */
  status?: { text: string; isOpen?: boolean };
  /** For the entry, or for a night. */
  price?: string;
  /** For example "Great deal · 30% less than usual". */
  deal?: string;
  /** What it offers, in a few words. */
  about?: string;
  /** What somebody has said about it. */
  quote?: string;
  picture?: string;
  position?: { lat: number; lng: number };
  /** What to search for to learn more about it. */
  query: string;
  /** Its own pages. Each has the name of the button, such as "Website". */
  links: SiteOffer<Page>[];
};

/** The places that one site has. */
export type PlaceList<Page = SitePage> = SourcedList<Page> & {
  places: PlaceItem<Page>[];
  map?: InfoBoxPicture;
};

/** Places that fit the search. */
export type PlacesCard<Page = SitePage> = {
  kind: "places";
  title: string;
  /** For example the days that the prices are for. */
  notes: string[];
  lists: PlaceList<Page>[];
};

/** An article, a post or a video on another site. */
export type MediaItem<Page = SitePage> = {
  title: string;
  /** For example "CNN", "Reddit" or "YouTube". */
  page: Page;
  /** Who made it there. */
  author?: string;
  /** The sign of the site, and what it is about: like `SiteOffer.logo`. */
  logo?: string;
  picture?: string;
  /** For example "10:29". */
  duration?: string;
  /** When it was "5 hours ago", as an ISO date if that is known. */
  age?: string;
  publishedAt?: string;
  /** For example "190+ comments". */
  note?: string;
  /** What somebody else wrote about it. */
  comment?: string;
};

export type MediaCard<Page = SitePage> = {
  /** Clips are videos that are taller than wide. */
  kind: "news" | "posts" | "videos" | "clips";
  title?: string;
  items: MediaItem<Page>[];
};

/** A picture on another site. */
export type ImageItem<Page = SitePage> = {
  /** What the page is called. */
  title: string;
  page: Page;
  /** A small version, from this app. */
  picture: string;
  /** The picture itself, on the site that has it. */
  image?: string;
  width: number;
  height: number;
};

/** Pictures of the subject of the search. */
export type ImagesCard<Page = SitePage> = {
  kind: "images";
  images: ImageItem<Page>[];
};

/** Something to buy, to cook or to do. */
export type ListingItem<Page = SitePage> = {
  title: string;
  /** Who has it. Of a shop, only the name is known. */
  page: Page;
  picture?: string;
  rating?: ResultRating;
  price?: string;
  /** What it cost before. */
  oldPrice?: string;
  /** For example "50% off". */
  badge?: string;
  /** For example "2 hr 45 min", "Pre-owned" or "Free delivery". */
  facts: string[];
  /** What it takes to cook it. */
  ingredients?: string;
};

export type ListingCard<Page = SitePage> = {
  kind: "products" | "recipes" | "tours";
  items: ListingItem<Page>[];
};

/** Something to read on another site, without a picture. */
export type LinkItem<Page = SitePage> = {
  title: string;
  page: Page;
  /** For example "Zhang" and "Cited by 1136". */
  facts: string[];
  logo?: string;
};

/** Papers about the subject, or sites that have lists of what is wanted. */
export type LinksCard<Page = SitePage> = {
  kind: "links";
  title: string;
  items: LinkItem<Page>[];
};

export type JobItem<Page = SitePage> = {
  title: string;
  company: string;
  /** Where it is, and which site says so: "Bern", "via LinkedIn". */
  notes: string[];
  /** For example "8 days ago", "$30 an hour" or "Full-time". */
  facts: string[];
  logo?: string;
  /** What the company writes, with its line breaks. */
  text?: string;
  /** Where to apply. */
  offers: SiteOffer<Page>[];
};

export type JobsCard<Page = SitePage> = {
  kind: "jobs";
  title: string;
  jobs: JobItem<Page>[];
};

/** A finished answer that a search engine shows instead of links. */
export type AnswerCard<Page = SitePage> = (
  | WeatherCard
  | PriceCard
  | ExchangeCard
  | ClockCard
  | FactCard
  | TranslationCard
  | SportsCard
  | FlightCard
  | FaresCard<Page>
  | TrainsCard<Page>
  | RouteCard
  | QuakesCard
  | WatchCard<Page>
  | EpisodesCard<Page>
  | ShowtimesCard
  | EventsCard<Page>
  | GalleryCard
  | PronunciationCard
  | AnimalsCard
  | PlacesCard<Page>
  | QuestionsCard
  | MediaCard<Page>
  | ImagesCard<Page>
  | ListingCard<Page>
  | LinksCard<Page>
  | JobsCard<Page>
) & {
  /** So many results come before it. Without this it stands above them. */
  after?: number;
};

/** A line of /api/answer. */
export type AiAnswerUpdate = AiAnswer &
  /** In one line at most, if the search was too early for them. */
  Partial<SearchExtras>;

export type SearchProviderFailure = {
  engine: string;
  reason: string;
};

/** Without a name, the search engine does not know where the visitor is. */
export type SearchArea = { name?: string };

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
  /** Where the results are for, if that matters. */
  area?: SearchArea;
  /** Only on the first page, like the info boxes. */
  cards: AnswerCard[];
  /** At most one so far. */
  infoboxes: InfoBox[];
  providerFailures: SearchProviderFailure[];
  hasMore: boolean;
  nextPageCursor?: string;
};

/** What an engine shows besides its results. */
export type SearchExtras = Pick<SearchResponse, "area" | "cards" | "infoboxes">;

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
