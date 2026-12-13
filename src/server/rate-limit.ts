import { readIntegerEnv } from "@/server/env";
import { type AdminSearchRedisClient, getRedisClient } from "@/server/redis";

type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
};

type RateLimitOptions = {
  windowMs?: number;
  maxRequests?: number;
};

type MemoryEntry = {
  count: number;
  resetAt: number;
};

const MEMORY_STORE_MAX_ENTRIES = 10_000;
const MEMORY_STORE_PRUNE_INTERVAL_MS = 60_000;
const memoryStore = new Map<string, MemoryEntry>();
let lastMemoryStorePruneAt = 0;

function getWindowMs(options?: RateLimitOptions) {
  return (
    options?.windowMs ?? readIntegerEnv("SEARCH_RATE_LIMIT_WINDOW_MS", 60_000)
  );
}

function getMaxRequests(options?: RateLimitOptions) {
  return options?.maxRequests ?? readIntegerEnv("SEARCH_RATE_LIMIT_MAX", 30);
}

function pruneMemoryStore(now: number) {
  if (now - lastMemoryStorePruneAt < MEMORY_STORE_PRUNE_INTERVAL_MS) {
    return;
  }

  lastMemoryStorePruneAt = now;

  for (const [key, entry] of memoryStore) {
    if (entry.resetAt <= now) {
      memoryStore.delete(key);
    }
  }
}

async function checkMemoryRateLimit(
  key: string,
  options?: RateLimitOptions,
  now = Date.now(),
): Promise<RateLimitResult> {
  const windowMs = getWindowMs(options);
  const limit = getMaxRequests(options);

  pruneMemoryStore(now);

  const current = memoryStore.get(key);

  if (!current || current.resetAt <= now) {
    // Renewed windows are recent too. Keep eviction O(1) between sweeps.
    memoryStore.delete(key);
    memoryStore.set(key, {
      count: 1,
      resetAt: now + windowMs,
    });
    if (memoryStore.size > MEMORY_STORE_MAX_ENTRIES) {
      const oldest = memoryStore.keys().next();
      if (!oldest.done) {
        memoryStore.delete(oldest.value);
      }
    }

    return {
      allowed: true,
      limit,
      remaining: Math.max(limit - 1, 0),
      resetAt: now + windowMs,
    };
  }

  current.count += 1;
  memoryStore.delete(key);
  memoryStore.set(key, current);

  return {
    allowed: current.count <= limit,
    limit,
    remaining: Math.max(limit - current.count, 0),
    resetAt: current.resetAt,
  };
}

type ResolveRedisClient = () => AdminSearchRedisClient | null;

export function createRateLimitChecker(
  resolveRedisClient: ResolveRedisClient,
  now: () => number = Date.now,
) {
  return async function checkRateLimit(
    key: string,
    options?: RateLimitOptions,
  ): Promise<RateLimitResult> {
    const redis = resolveRedisClient();
    const windowMs = getWindowMs(options);
    const limit = getMaxRequests(options);

    if (!redis) {
      return checkMemoryRateLimit(key, options, now());
    }

    const namespacedKey = `adminsearch:ratelimit:${key}`;

    try {
      const [total, ttl] = await redis.adminsearchRateLimit(
        namespacedKey,
        windowMs,
      );
      const resetAt = now() + Math.max(ttl, 0);

      return {
        allowed: total <= limit,
        limit,
        remaining: Math.max(limit - total, 0),
        resetAt,
      };
    } catch {
      return checkMemoryRateLimit(key, options, now());
    }
  };
}

export const checkRateLimit = createRateLimitChecker(getRedisClient);

export function createRateLimitHeaders(result: RateLimitResult) {
  return {
    "x-ratelimit-limit": String(result.limit),
    "x-ratelimit-remaining": String(result.remaining),
    "x-ratelimit-reset": String(result.resetAt),
  };
}
