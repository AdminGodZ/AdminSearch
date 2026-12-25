import { isIPv6 } from "node:net";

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

// The page and the API route can load separate copies of this module; both
// must count a client in the same place.
const storeKey = Symbol.for("adminsearch.rate-limit");
const processWide = globalThis as typeof globalThis & {
  [storeKey]?: { entries: Map<string, MemoryEntry>; prunedAt: number };
};
processWide[storeKey] ??= { entries: new Map(), prunedAt: 0 };
const memory = processWide[storeKey];
const memoryStore = memory.entries;

function getWindowMs(options?: RateLimitOptions) {
  return (
    options?.windowMs ?? readIntegerEnv("SEARCH_RATE_LIMIT_WINDOW_MS", 60_000)
  );
}

function getMaxRequests(options?: RateLimitOptions) {
  return options?.maxRequests ?? readIntegerEnv("SEARCH_RATE_LIMIT_MAX", 30);
}

function pruneMemoryStore(now: number) {
  if (now - memory.prunedAt < MEMORY_STORE_PRUNE_INTERVAL_MS) {
    return;
  }

  memory.prunedAt = now;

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

/** The /64 of an IPv6 address, written the same for every spelling of it. */
function ipv6Network(address: string) {
  const { hostname } = new URL(`http://[${address.replace(/%.*$/u, "")}]/`);
  const [head, tail] = hostname.slice(1, -1).split("::");
  const groups = head ? head.split(":") : [];

  if (tail !== undefined) {
    const end = tail ? tail.split(":") : [];
    groups.push(...Array(8 - groups.length - end.length).fill("0"), ...end);
  }

  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * An IPv6 client can use any address of its /64, so the network is limited,
 * not the address. Keys are an address, optionally behind a "scope:" prefix.
 */
function limitedKey(key: string) {
  const scope = isIPv6(key) ? "" : key.slice(0, key.indexOf(":") + 1);
  const address = key.slice(scope.length);
  return isIPv6(address) ? `${scope}${ipv6Network(address)}` : key;
}

type ResolveRedisClient = () => AdminSearchRedisClient | null;

export function createRateLimitChecker(
  resolveRedisClient: ResolveRedisClient,
  now: () => number = Date.now,
) {
  return async function checkRateLimit(
    client: string,
    options?: RateLimitOptions,
  ): Promise<RateLimitResult> {
    const key = limitedKey(client);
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

      if (!Number.isFinite(total) || !Number.isFinite(ttl)) {
        throw new TypeError("Unexpected rate limit reply");
      }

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
