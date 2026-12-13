import { type EngineStateStore, setEngineStateStore } from "@/server/engines";
import { getRedisClient } from "@/server/redis";

// Engine bans and Mojeek's verification cookie survive restarts in Redis.
// Values include cookies, which are credentials: never log them.
const KEY_PREFIX = "adminsearch:engine-state:v1:";

type RedisLike = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: "PX", ttlMs: number): Promise<unknown>;
};

export function createRedisEngineStateStore(
  redis: RedisLike,
): EngineStateStore {
  return {
    get: (key) => redis.get(`${KEY_PREFIX}${key}`),
    async set(key, value, ttlMs) {
      await redis.set(
        `${KEY_PREFIX}${key}`,
        value,
        "PX",
        Math.max(1, Math.ceil(ttlMs)),
      );
    },
  };
}

function getEngineStateRedisUrl() {
  return (
    process.env.RATE_LIMIT_REDIS_URL?.trim() ||
    process.env.SEARCH_CONTINUATION_REDIS_URL?.trim() ||
    undefined
  );
}

const installedKey = Symbol.for("adminsearch.engine-state-store");
const installed = globalThis as typeof globalThis & {
  [installedKey]?: string;
};

/** Connects the engine layer to Redis once per process, when configured. */
export function installEngineStateStore() {
  const url = getEngineStateRedisUrl() ?? "";
  if (installed[installedKey] === url) return;
  installed[installedKey] = url;

  try {
    const redis = url ? getRedisClient(url) : null;
    setEngineStateStore(redis ? createRedisEngineStateStore(redis) : undefined);
  } catch {
    // Without a store the engines keep their state in memory.
    setEngineStateStore(undefined);
  }
}
