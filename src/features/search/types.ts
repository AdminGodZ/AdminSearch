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
  displayUrl?: string;
  snippet?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  previewUrl?: string;
  author?: string;
  duration?: string;
  publishedAt?: string;
  source?: string;
  imageSource?: string;
  resolution?: string;
  imageFormat?: string;
  fileSize?: string;
  metadata?: string;
  views?: string;
  engine?: string;
  engines?: string[];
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
  answers: string[];
  /** Reserved for API clients reading older responses. */
  infoboxes: never[];
  providerFailures: SearchProviderFailure[];
  hasMore: boolean;
  nextPageCursor?: string;
};

export type SearchPreview = {
  requestKey: string;
  results: SearchResult[];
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
