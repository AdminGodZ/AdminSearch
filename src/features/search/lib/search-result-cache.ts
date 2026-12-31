import type {
  ResultLink,
  SearchResponse,
  SearchResult,
} from "@/features/search/types";
import { isAiAnswer } from "./ai-answer.ts";
import { isAnswerCard, isInfoBox, isPictureSource } from "./extras.ts";
import { normalizeWebUrl } from "./safe-url.ts";
import { isSearchArea } from "./search-area.ts";

type ResultReuseMode = "cache" | "fresh";

type SearchCacheEntry = {
  data: SearchResponse;
  cachedAt: number;
};

type SearchCacheIndexEntry = {
  bytes: number;
  cachedAt: number;
  key: string;
};

type SearchCacheIndexPayload = {
  entries?: SearchCacheIndexEntry[];
  version?: number;
};

type SearchCacheStorage = Pick<Storage, "getItem" | "removeItem" | "setItem">;

type SearchResultCacheOptions = {
  byteLength?: (value: string) => number;
  maxBytes?: number;
  maxEntries?: number;
  now?: () => number;
  schedulePersistence?: (callback: () => void) => void;
  storage?: SearchCacheStorage;
  storageNamespace?: string;
  ttlMs?: number;
};

export const SEARCH_CACHE_TTL_MS = 30 * 60 * 1000;
const PARTIAL_CACHE_TTL_MS = 60_000;
const SEARCH_CACHE_MAX_ENTRIES = 20;
const SEARCH_CACHE_MAX_BYTES = 2 * 1024 * 1024;

const SEARCH_CACHE_INDEX_VERSION = 1;
const SEARCH_CACHE_MAX_KEY_LENGTH = 4096;
const DEFAULT_STORAGE_NAMESPACE =
  "adminsearch-search-results-cache:incremental-v1";
const LEGACY_STORAGE_KEY = "adminsearch-search-results-cache-v4";

function defaultByteLength(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

function isValidIndexEntry(value: unknown): value is SearchCacheIndexEntry {
  if (!value || typeof value !== "object") {
    return false;
  }

  const entry = value as Partial<SearchCacheIndexEntry>;

  return (
    typeof entry.key === "string" &&
    entry.key.length <= SEARCH_CACHE_MAX_KEY_LENGTH &&
    typeof entry.cachedAt === "number" &&
    Number.isFinite(entry.cachedAt) &&
    typeof entry.bytes === "number" &&
    Number.isFinite(entry.bytes) &&
    entry.bytes >= 0
  );
}

function canReuse(data: SearchResponse) {
  // Never persist a local command, total outage or degraded first page.
  // Keep already loaded pages briefly if a single source later fails.
  return (
    !data.transient &&
    (!data.providerFailures?.length ||
      (data.page > 1 && data.results.length > 0))
  );
}
function isExpired(entry: SearchCacheEntry, now: number, ttlMs: number) {
  const age = now - entry.cachedAt;
  return (
    age < 0 ||
    age >
      (entry.data.providerFailures?.length
        ? Math.min(ttlMs, PARTIAL_CACHE_TTL_MS)
        : ttlMs)
  );
}

function isLink({ openUrl, title, url }: ResultLink) {
  return (
    typeof title === "string" &&
    !!normalizeWebUrl(url) &&
    (openUrl === undefined ||
      (typeof openUrl === "string" && /^\/api\/open\?/u.test(openUrl)))
  );
}

/** What else is shown of a result: texts, a picture of ours, and links. */
function hasValidDetails({ facts, links, picture, rating }: SearchResult) {
  return (
    (rating === undefined || typeof rating?.value === "string") &&
    [facts, ...(links ?? []).map((link) => link?.facts)].every(
      (list) =>
        list === undefined ||
        (Array.isArray(list) && list.every((fact) => typeof fact === "string")),
    ) &&
    (picture === undefined || isPictureSource(picture)) &&
    (links === undefined ||
      (Array.isArray(links) && links.every((link) => link && isLink(link))))
  );
}

function isValidCacheEntry(value: unknown): value is SearchCacheEntry {
  if (!value || typeof value !== "object") {
    return false;
  }

  const entry = value as Partial<SearchCacheEntry>;

  return (
    typeof entry.cachedAt === "number" &&
    Number.isFinite(entry.cachedAt) &&
    typeof entry.data?.query === "string" &&
    Number.isInteger(entry.data.page) &&
    entry.data.page > 0 &&
    Array.isArray(entry.data.results) &&
    entry.data.results.every(
      (result) =>
        result &&
        typeof result.id === "string" &&
        isLink(result) &&
        hasValidDetails(result) &&
        (!result.thumbnailUrl || !!normalizeWebUrl(result.thumbnailUrl)) &&
        (!result.imageUrl || !!normalizeWebUrl(result.imageUrl)) &&
        (result.engine === undefined || typeof result.engine === "string") &&
        (result.engines === undefined ||
          (Array.isArray(result.engines) &&
            result.engines.every((id: unknown) => typeof id === "string"))),
    ) &&
    Array.isArray(entry.data.suggestions) &&
    entry.data.suggestions.every((item) => typeof item === "string") &&
    (entry.data.correction === undefined ||
      typeof entry.data.correction === "string") &&
    (entry.data.area === undefined || isSearchArea(entry.data.area)) &&
    Array.isArray(entry.data.answers) &&
    entry.data.answers.every((item) => typeof item === "string") &&
    (entry.data.aiAnswer === undefined || isAiAnswer(entry.data.aiAnswer)) &&
    Array.isArray(entry.data.cards) &&
    entry.data.cards.every(isAnswerCard) &&
    Array.isArray(entry.data.infoboxes) &&
    entry.data.infoboxes.every(isInfoBox) &&
    Array.isArray(entry.data.providerFailures) &&
    entry.data.providerFailures.every(
      (failure) =>
        failure &&
        typeof failure.engine === "string" &&
        typeof failure.reason === "string",
    ) &&
    canReuse(entry.data)
  );
}

export function createSearchResultCache({
  byteLength = defaultByteLength,
  maxBytes = SEARCH_CACHE_MAX_BYTES,
  maxEntries = SEARCH_CACHE_MAX_ENTRIES,
  now = Date.now,
  schedulePersistence = (callback) => callback(),
  storage,
  storageNamespace = DEFAULT_STORAGE_NAMESPACE,
  ttlMs = SEARCH_CACHE_TTL_MS,
}: SearchResultCacheOptions = {}) {
  const indexStorageKey = `${storageNamespace}:index`;
  const entryStoragePrefix = `${storageNamespace}:entry:`;
  const memoryCache = new Map<string, SearchCacheEntry>();
  const persistedIndex = new Map<string, SearchCacheIndexEntry>();
  const pendingKeys = new Set<string>();
  let hasLoadedIndex = false;
  let persistenceScheduled = false;

  function entryStorageKey(key: string) {
    return `${entryStoragePrefix}${encodeURIComponent(key)}`;
  }

  function safelyRemoveStoredEntry(key: string) {
    try {
      storage?.removeItem(entryStorageKey(key));
    } catch {
      // Browser storage can be unavailable; the bounded in-memory cache still works.
    }
  }

  function removePersistedEntry(key: string) {
    persistedIndex.delete(key);
    safelyRemoveStoredEntry(key);
  }

  function loadIndex() {
    if (hasLoadedIndex || !storage) {
      return;
    }

    hasLoadedIndex = true;

    try {
      storage.removeItem(LEGACY_STORAGE_KEY);
      const rawValue = storage.getItem(indexStorageKey);

      if (!rawValue) {
        return;
      }

      const payload = JSON.parse(rawValue) as SearchCacheIndexPayload;

      if (
        payload.version !== SEARCH_CACHE_INDEX_VERSION ||
        !Array.isArray(payload.entries)
      ) {
        storage.removeItem(indexStorageKey);
        return;
      }

      const currentTime = now();
      const validEntries = payload.entries
        .filter(isValidIndexEntry)
        .sort((first, second) => second.cachedAt - first.cachedAt);
      let needsIndexRewrite = validEntries.length !== payload.entries.length;
      let retainedBytes = 0;

      for (const entry of validEntries) {
        if (persistedIndex.has(entry.key)) {
          needsIndexRewrite = true;
          continue;
        }

        const isExpired = currentTime - entry.cachedAt > ttlMs;
        const exceedsBounds =
          persistedIndex.size >= maxEntries ||
          retainedBytes + entry.bytes > maxBytes;

        if (isExpired || exceedsBounds) {
          safelyRemoveStoredEntry(entry.key);
          needsIndexRewrite = true;
          continue;
        }

        persistedIndex.set(entry.key, entry);
        retainedBytes += entry.bytes;
      }

      if (needsIndexRewrite) {
        scheduleFlush();
      }
    } catch {
      persistedIndex.clear();

      try {
        storage.removeItem(indexStorageKey);
      } catch {
        // Ignore storage access failures and retain memory-only behavior.
      }
    }
  }

  function pruneMemoryCache() {
    const currentTime = now();

    for (const [key, entry] of memoryCache) {
      if (isExpired(entry, currentTime, ttlMs)) {
        memoryCache.delete(key);
        pendingKeys.add(key);
      }
    }

    const entries = [...memoryCache.entries()].sort(
      (first, second) => second[1].cachedAt - first[1].cachedAt,
    );

    for (const [key] of entries.slice(maxEntries)) {
      memoryCache.delete(key);
    }
  }

  function persistIndex(writtenKeys: Set<string>) {
    if (!storage) {
      return;
    }

    try {
      if (persistedIndex.size === 0) {
        storage.removeItem(indexStorageKey);
        return;
      }

      storage.setItem(
        indexStorageKey,
        JSON.stringify({
          version: SEARCH_CACHE_INDEX_VERSION,
          entries: [...persistedIndex.values()].sort(
            (first, second) => second.cachedAt - first.cachedAt,
          ),
        } satisfies SearchCacheIndexPayload),
      );
    } catch {
      // Do not retry a large serialization after quota/security failures.
      for (const key of writtenKeys) {
        removePersistedEntry(key);
      }
    }
  }

  function makeRoomForEntry(key: string, bytes: number) {
    let retainedBytes = [...persistedIndex.values()].reduce(
      (total, entry) => total + entry.bytes,
      0,
    );
    const existingBytes = persistedIndex.get(key)?.bytes ?? 0;
    retainedBytes -= existingBytes;

    const oldestEntries = [...persistedIndex.values()]
      .filter((entry) => entry.key !== key)
      .sort((first, second) => first.cachedAt - second.cachedAt);

    while (
      oldestEntries.length > 0 &&
      (retainedBytes + bytes > maxBytes ||
        persistedIndex.size - (persistedIndex.has(key) ? 1 : 0) >= maxEntries)
    ) {
      const oldest = oldestEntries.shift();

      if (!oldest) {
        break;
      }

      retainedBytes -= oldest.bytes;
      removePersistedEntry(oldest.key);
    }
  }

  function flushPersistence() {
    persistenceScheduled = false;
    loadIndex();

    if (!storage) {
      pendingKeys.clear();
      return;
    }

    pruneMemoryCache();
    const keysToPersist = [...pendingKeys];
    const writtenKeys = new Set<string>();
    pendingKeys.clear();

    for (const key of keysToPersist) {
      const entry = memoryCache.get(key);

      if (!entry) {
        removePersistedEntry(key);
        continue;
      }

      let serializedEntry: string;

      try {
        serializedEntry = JSON.stringify(entry);
      } catch {
        removePersistedEntry(key);
        continue;
      }

      const bytes = byteLength(serializedEntry);

      if (bytes > maxBytes) {
        removePersistedEntry(key);
        continue;
      }

      makeRoomForEntry(key, bytes);

      try {
        storage.setItem(entryStorageKey(key), serializedEntry);
        persistedIndex.set(key, {
          key,
          cachedAt: entry.cachedAt,
          bytes,
        });
        writtenKeys.add(key);
      } catch {
        removePersistedEntry(key);
      }
    }

    persistIndex(writtenKeys);
  }

  function scheduleFlush() {
    if (!storage) {
      pendingKeys.clear();
      return;
    }

    if (persistenceScheduled) {
      return;
    }

    persistenceScheduled = true;

    try {
      schedulePersistence(flushPersistence);
    } catch {
      persistenceScheduled = false;
    }
  }

  function write(mode: ResultReuseMode, key: string, data: SearchResponse) {
    if (mode !== "cache" || key.length > SEARCH_CACHE_MAX_KEY_LENGTH) {
      return;
    }

    loadIndex();

    if (!canReuse(data)) {
      memoryCache.delete(key);
      pendingKeys.add(key);
      scheduleFlush();
      return;
    }

    memoryCache.set(key, {
      data,
      cachedAt: now(),
    });
    pendingKeys.add(key);
    pruneMemoryCache();
    scheduleFlush();
  }

  function read(mode: ResultReuseMode, key: string, requestedPage: number) {
    if (mode !== "cache" || key.length > SEARCH_CACHE_MAX_KEY_LENGTH) {
      return undefined;
    }

    loadIndex();
    let entry = memoryCache.get(key);

    // A deferred deletion must take effect before the idle callback runs.
    if (!entry && !pendingKeys.has(key) && persistedIndex.has(key) && storage) {
      try {
        const indexEntry = persistedIndex.get(key);
        const rawEntry = storage.getItem(entryStorageKey(key));
        const hasExpectedSize =
          rawEntry !== null &&
          indexEntry !== undefined &&
          byteLength(rawEntry) === indexEntry.bytes;
        const parsedEntry = hasExpectedSize
          ? (JSON.parse(rawEntry) as unknown)
          : null;

        if (
          isValidCacheEntry(parsedEntry) &&
          parsedEntry.cachedAt === indexEntry?.cachedAt
        ) {
          entry = parsedEntry;
          memoryCache.set(key, entry);
        } else {
          removePersistedEntry(key);
          scheduleFlush();
        }
      } catch {
        removePersistedEntry(key);
        scheduleFlush();
      }
    }

    if (!entry) {
      return undefined;
    }

    if (isExpired(entry, now(), ttlMs)) {
      memoryCache.delete(key);
      pendingKeys.add(key);
      scheduleFlush();
      return undefined;
    }

    if (entry.data.page < requestedPage) {
      return undefined;
    }

    return entry.data;
  }

  return {
    flush: flushPersistence,
    read,
    write,
  };
}

function getBrowserStorage() {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function scheduleBrowserPersistence(callback: () => void) {
  if (typeof window === "undefined") {
    return;
  }

  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => callback(), { timeout: 1_000 });
    return;
  }

  window.setTimeout(callback, 50);
}

const browserSearchCache = createSearchResultCache({
  storage: getBrowserStorage(),
  schedulePersistence: scheduleBrowserPersistence,
});

export function writeSearchCache(
  mode: ResultReuseMode,
  key: string,
  data: SearchResponse,
) {
  browserSearchCache.write(mode, key, data);
}

export function readSearchCache(
  mode: ResultReuseMode,
  key: string,
  requestedPage: number,
) {
  return browserSearchCache.read(mode, key, requestedPage);
}
