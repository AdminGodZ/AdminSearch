import { createHash, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { deflateRaw, inflateRaw } from "node:zlib";
import { LRUCache } from "lru-cache";

import { SEARCH_MAX_PAGE } from "@/features/search/lib/limits";
import {
  isPaginationState,
  type PaginationState,
} from "@/features/search/server/search-pagination";
import { readIntegerEnv } from "@/server/env";
import { getRedisClient } from "@/server/redis";

const CURSOR_PREFIX = "search_v2_";
const CURSOR_ID_PATTERN = /^[\w-]{24}$/u;
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_RETRY_TTL_MS = 60 * 1000;
const DEFAULT_MEMORY_MAX_ENTRIES = 1_000;
// Keep large photo batches without blocking the event loop or retaining
// their complete, uncompressed payload in Redis and the in-process cache.
const COMPRESS_AT_BYTES = 16 * 1024;
const MAX_RAW_BYTES = 8 * 1024 * 1024;
const MAX_SERIALIZED_STATE_BYTES = 2 * 1024 * 1024;
const compress = promisify(deflateRaw);
const expand = promisify(inflateRaw);
const REDIS_KEY_PREFIX = "adminsearch:search-continuation:v2:";

export type SearchContinuationState = {
  version: 1;
  fingerprint: string;
  nextClientPage: number;
  pagination: PaginationState;
};

// The initial HTML and JSON route can load separate copies of this module.
const storeKey = Symbol.for("adminsearch.continuations.v2");
const stores = globalThis as typeof globalThis & {
  [storeKey]?: LRUCache<string, string>;
};
stores[storeKey] ??= new LRUCache<string, string>({
  max: getMemoryMaxEntries(),
  maxSize: 48 * 1024 * 1024,
  sizeCalculation: (value) => Buffer.byteLength(value),
  ttlAutopurge: true,
});
const memoryContinuations = stores[storeKey];

function getContinuationTtlMs() {
  return readIntegerEnv("SEARCH_CONTINUATION_TTL_MS", DEFAULT_TTL_MS, {
    min: 60_000,
    max: 60 * 60 * 1000,
  });
}

function getRetryTtlMs() {
  return readIntegerEnv(
    "SEARCH_CONTINUATION_RETRY_TTL_MS",
    DEFAULT_RETRY_TTL_MS,
    { min: 10_000, max: 5 * 60 * 1000 },
  );
}

function getMemoryMaxEntries() {
  return readIntegerEnv(
    "SEARCH_CONTINUATION_MEMORY_MAX_ENTRIES",
    DEFAULT_MEMORY_MAX_ENTRIES,
    { min: 10, max: 10_000 },
  );
}

function getContinuationRedisUrl() {
  return (
    process.env.SEARCH_CONTINUATION_REDIS_URL?.trim() ||
    process.env.RATE_LIMIT_REDIS_URL
  );
}

function isSearchContinuationState(
  value: unknown,
): value is SearchContinuationState {
  if (!value || typeof value !== "object") {
    return false;
  }

  const state = value as Partial<SearchContinuationState>;

  return (
    state.version === 1 &&
    typeof state.fingerprint === "string" &&
    /^[\w-]{43}$/u.test(state.fingerprint) &&
    Number.isInteger(state.nextClientPage) &&
    Number(state.nextClientPage) >= 2 &&
    Number(state.nextClientPage) <= SEARCH_MAX_PAGE &&
    isPaginationState(state.pagination) &&
    state.pagination.nextUpstreamPage <= SEARCH_MAX_PAGE + 1
  );
}

async function serializeState(state: SearchContinuationState) {
  if (!isSearchContinuationState(state)) return undefined;
  const raw = JSON.stringify(state);
  const length = Buffer.byteLength(raw);
  if (length > MAX_RAW_BYTES) return undefined;
  if (length < COMPRESS_AT_BYTES) return raw;
  const compressed = await compress(raw, { level: 1 });
  const encoded = `z.${compressed.toString("base64")}`;
  return encoded.length <= MAX_SERIALIZED_STATE_BYTES ? encoded : undefined;
}

async function parseState(serialized: string) {
  if (Buffer.byteLength(serialized) > MAX_SERIALIZED_STATE_BYTES)
    return undefined;
  try {
    const raw = serialized.startsWith("z.")
      ? (
          await expand(Buffer.from(serialized.slice(2), "base64"), {
            maxOutputLength: MAX_RAW_BYTES,
          })
        ).toString("utf8")
      : serialized;
    const value: unknown = JSON.parse(raw);
    return isSearchContinuationState(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function parseCursor(cursor: string) {
  if (!cursor.startsWith(CURSOR_PREFIX)) {
    return undefined;
  }

  const id = cursor.slice(CURSOR_PREFIX.length);
  return CURSOR_ID_PATTERN.test(id) ? id : undefined;
}

function toRedisKey(id: string) {
  return `${REDIS_KEY_PREFIX}${id}`;
}

export function createSearchContinuationFingerprint(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(value) ?? "null")
    .digest("base64url");
}

export async function saveSearchContinuation(state: SearchContinuationState) {
  const serializedState = await serializeState(state);

  if (!serializedState) {
    return undefined;
  }

  const id = randomBytes(18).toString("base64url");
  const key = toRedisKey(id);
  const cursor = `${CURSOR_PREFIX}${id}`;
  const ttlMs = getContinuationTtlMs();
  const redis = getRedisClient(getContinuationRedisUrl());

  if (redis) {
    try {
      await redis.set(key, serializedState, "PX", ttlMs);
      return cursor;
    } catch {
      // The bounded process-local store keeps single-instance search usable.
    }
  }

  memoryContinuations.set(key, serializedState, { ttl: ttlMs });

  return cursor;
}

export async function loadSearchContinuation(cursor: string) {
  const id = parseCursor(cursor);

  if (!id) {
    return undefined;
  }

  const key = toRedisKey(id);
  const memoryState = memoryContinuations.get(key);

  if (memoryState) {
    return parseState(memoryState);
  }

  const redis = getRedisClient(getContinuationRedisUrl());

  if (!redis) {
    return undefined;
  }

  try {
    const serializedState = await redis.get(key);
    return serializedState ? parseState(serializedState) : undefined;
  } catch {
    return undefined;
  }
}

export async function shortenSearchContinuation(cursor: string) {
  const id = parseCursor(cursor);

  if (!id) {
    return;
  }

  const key = toRedisKey(id);
  const retryTtlMs = getRetryTtlMs();
  const memoryEntry = memoryContinuations.get(key);

  if (memoryEntry) {
    if (memoryContinuations.getRemainingTTL(key) > retryTtlMs) {
      memoryContinuations.set(key, memoryEntry, { ttl: retryTtlMs });
    }
    return;
  }

  const redis = getRedisClient(getContinuationRedisUrl());

  if (!redis) {
    return;
  }

  try {
    // Retrying a cursor near expiry must never extend its lifetime.
    await redis.pexpire(key, retryTtlMs, "LT");
  } catch {
    // Expiration is best-effort; the original bounded TTL still applies.
  }
}
