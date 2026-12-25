import Redis from "ioredis";

/** A command, or a connection that stopped answering, is given up after this. */
const COMMAND_TIMEOUT_MS = 1_000;

const RATE_LIMIT_SCRIPT = `
local window = tonumber(ARGV[1])

if not window or window <= 0 or window % 1 ~= 0 then
  return redis.error_reply("rate limit window must be a positive integer")
end

local created = redis.call("SET", KEYS[1], 1, "PX", window, "NX")

if created then
  return { 1, window }
end

local total = redis.call("INCR", KEYS[1])
local ttl = redis.call("PTTL", KEYS[1])

if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], window)
  ttl = redis.call("PTTL", KEYS[1])
end

return { total, ttl }
`;

export type AdminSearchRedisClient = Redis & {
  adminsearchRateLimit(
    key: string,
    windowMs: number,
  ): Promise<[number, number]>;
};

declare global {
  // `var` is required for a process-wide cache that survives Next.js reloads.
  // eslint-disable-next-line no-var
  var __adminsearchRedisClients: Map<string, Redis | null> | undefined;
}

function normalizeRedisUrl(redisUrl: string) {
  try {
    const url = new URL(redisUrl);

    if (
      (url.protocol === "redis:" || url.protocol === "rediss:") &&
      !url.searchParams.has("family")
    ) {
      url.searchParams.set("family", "0");
      return url.toString();
    }
  } catch {
    return redisUrl;
  }

  return redisUrl;
}

function configureRedisClient(client: Redis) {
  const configuredClient = client as AdminSearchRedisClient;

  if (typeof configuredClient.adminsearchRateLimit !== "function") {
    client.defineCommand("adminsearchRateLimit", {
      numberOfKeys: 1,
      lua: RATE_LIMIT_SCRIPT,
    });
  }

  return configuredClient;
}

/**
 * Without this every command would wait in the client's offline queue for a
 * reconnect, seconds apart while Redis is down. One reconnect is waited for;
 * after it fails, commands are refused at once until Redis is back.
 */
function failFastWhileDown(client: Redis) {
  let closes = 0;

  client.on("close", () => {
    closes += 1;
    client.options.enableOfflineQueue = closes < 2;
  });
  client.on("ready", () => {
    closes = 0;
    client.options.enableOfflineQueue = true;
  });
}

function createClient(redisUrl: string) {
  try {
    const client = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      commandTimeout: COMMAND_TIMEOUT_MS,
      socketTimeout: COMMAND_TIMEOUT_MS,
    });

    client.on("error", () => {
      // Callers provide a bounded in-memory fallback when Redis is unavailable.
    });
    failFastWhileDown(client);
    return client;
  } catch {
    // The URL can hold a password: never log it or the parser's message.
    console.warn("[redis] invalid connection URL, keeping state in memory");
    return null;
  }
}

/** The process-wide client for a URL; null when it is unset or unusable. */
export function getRedisClient(redisUrl = process.env.RATE_LIMIT_REDIS_URL) {
  const trimmedUrl = redisUrl?.trim();

  if (!trimmedUrl) {
    return null;
  }

  const normalizedUrl = normalizeRedisUrl(trimmedUrl);
  const clients =
    globalThis.__adminsearchRedisClients ?? new Map<string, Redis | null>();
  globalThis.__adminsearchRedisClients = clients;

  let client = clients.get(normalizedUrl);

  if (client === undefined) {
    client = createClient(normalizedUrl);
    clients.set(normalizedUrl, client);
  }

  return client && configureRedisClient(client);
}
